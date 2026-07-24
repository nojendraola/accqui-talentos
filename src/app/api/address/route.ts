// GET /api/address?postcode=XXX — UK address lookup for the review flow's
// property step. Thin server-side proxy to Ideal Postcodes so the API key
// never reaches the browser.
//
// Contract (SHARED INTERFACE):
//   GET /api/address?postcode=XXX
//     -> { addresses: Array<{ full, postcode, line1, town }> }
//
// Behaviour:
//   - Strip whitespace, uppercase, validate a basic UK postcode shape.
//   - Missing / malformed postcode -> 400 { addresses: [], error }.
//   - No IDEAL_POSTCODES_API_KEY configured -> 200 { addresses: [], note }
//     (env-gated: the founder wires the key later; the widget degrades).
//   - Ideal Postcodes "not found" (HTTP 404 / code 4040) or empty result
//     -> 200 { addresses: [] }.
//   - Upstream network error, non-JSON body, or unexpected error code
//     -> 502 { addresses: [], error } with a GENERIC message. The key is
//     never echoed back in any branch.
//
// See node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md
// for this Next version's route-handler signature (bare `export async
// function GET(request: Request)`, Web Request/Response, Response.json).

// Talks to an external API over the network; keep it on the Node runtime.
export const runtime = "nodejs";

// UK postcode, whitespace-stripped and uppercased. Basic shape only — good
// enough to reject obvious junk before spending an upstream call.
const UK_POSTCODE = /^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/;

// Ideal Postcodes returns { code: 2000, result: [ { line_1, line_2,
// post_town, postcode }, ... ] } on success; a non-2000 code otherwise
// (4040 = postcode not found).
type IdealPostcodesAddress = {
  line_1?: string | null;
  line_2?: string | null;
  post_town?: string | null;
  postcode?: string | null;
};
type IdealPostcodesResponse = {
  code?: number;
  result?: IdealPostcodesAddress[];
};

// Public shape the client consumes.
type Address = { full: string; postcode: string; line1: string; town: string };

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function GET(request: Request): Promise<Response> {
  // --- 1. Read + normalise the postcode -----------------------------------
  const raw = new URL(request.url).searchParams.get("postcode") ?? "";
  const postcode = raw.replace(/\s+/g, "").toUpperCase();

  if (!postcode) {
    return json({ addresses: [], error: "Enter a postcode." }, 400);
  }
  if (!UK_POSTCODE.test(postcode)) {
    return json(
      { addresses: [], error: "That does not look like a UK postcode." },
      400,
    );
  }

  // --- 2. Env gate: no key -> graceful empty (200) ------------------------
  const apiKey = process.env.IDEAL_POSTCODES_API_KEY;
  if (!apiKey) {
    return json(
      { addresses: [], note: "Address lookup is not configured yet." },
      200,
    );
  }

  // --- 3. Call Ideal Postcodes --------------------------------------------
  const url = `https://api.ideal-postcodes.co.uk/v1/postcodes/${encodeURIComponent(
    postcode,
  )}?api_key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  let data: IdealPostcodesResponse;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    // Parse regardless of res.ok — a not-found postcode comes back as HTTP
    // 404 with a JSON body carrying code 4040. Guard the parse: a proxy or
    // gateway may return a non-JSON body, which must land in the 502 branch
    // rather than throw past the catch.
    data = (await res.json()) as IdealPostcodesResponse;
  } catch {
    // Network failure, timeout/abort, or non-JSON body. Never leak the key.
    return json(
      { addresses: [], error: "Address lookup is temporarily unavailable." },
      502,
    );
  } finally {
    clearTimeout(timeout);
  }

  // --- 4. Map the response -------------------------------------------------
  // 4040 = postcode not found -> a legitimate empty result, not an error.
  if (data?.code === 4040) {
    return json({ addresses: [] }, 200);
  }

  // Any other non-success code (bad key 4010/4020, rate limit, etc.) is an
  // upstream problem we surface generically — the key is never included.
  if (data?.code !== 2000 || !Array.isArray(data.result)) {
    return json(
      { addresses: [], error: "Address lookup is temporarily unavailable." },
      502,
    );
  }

  const addresses: Address[] = data.result.map((a) => {
    const line1 = (a.line_1 ?? "").trim();
    const line2 = (a.line_2 ?? "").trim();
    return {
      full: [line1, line2].filter(Boolean).join(", "),
      postcode: (a.postcode ?? postcode).trim(),
      line1,
      town: (a.post_town ?? "").trim(),
    };
  });

  return json({ addresses }, 200);
}
