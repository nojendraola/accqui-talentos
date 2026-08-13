// GET /api/address?postcode=XXX — UK address lookup.
//
// Thin server-side proxy so the provider key never reaches the browser. The
// provider call itself now lives behind the AddressProvider seam
// (src/lib/address/*), so swapping providers is a change there, not here.
//
// Contract (SHARED INTERFACE — the waitlist review flow renders this):
//   GET /api/address?postcode=XXX
//     -> { addresses: Array<{ id, full, postcode, line1, town }> }
//
//   `id` is new and additive: an opaque per-address provider id the browser
//   sends back when creating a property, so the SERVER can re-resolve the full
//   record. `full`, `postcode`, `line1` and `town` are unchanged.
//
// DELIBERATELY ABSENT: latitude, longitude, UPRN and country. The server reads
// those from the provider when creating a property; a coordinate that arrived
// via a browser is never trusted, so there is no reason to send one out.
//
// Behaviour:
//   - Missing / malformed postcode -> 400 { addresses: [], error }.
//   - No key configured -> 200 { addresses: [], note } (widget degrades).
//   - Postcode not found or empty result -> 200 { addresses: [] }.
//   - Upstream failure -> 502 { addresses: [], error } with a GENERIC message.
//     The key is never echoed back in any branch.
//
// See node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md
// for this Next version's route-handler signature.

import { getAddressProvider } from "@/lib/address/ideal-postcodes";
import {
  normalisePostcode,
  toAddressChoice,
  UK_POSTCODE_RE,
} from "@/lib/address/types";

// Talks to an external API over the network; keep it on the Node runtime.
export const runtime = "nodejs";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function GET(request: Request): Promise<Response> {
  const raw = new URL(request.url).searchParams.get("postcode") ?? "";
  const postcode = normalisePostcode(raw);

  if (!postcode) {
    return json({ addresses: [], error: "Enter a postcode." }, 400);
  }
  if (!UK_POSTCODE_RE.test(postcode)) {
    return json(
      { addresses: [], error: "That does not look like a UK postcode." },
      400,
    );
  }

  const provider = getAddressProvider();
  const outcome = await provider.lookupByPostcode(postcode);

  switch (outcome.kind) {
    case "not_configured":
      return json(
        { addresses: [], note: "Address lookup is not configured yet." },
        200,
      );
    case "not_found":
      return json({ addresses: [] }, 200);
    case "provider_error":
      // MEASURED: this said "temporarily unavailable" for every provider
      // failure, including a DEPLETED API KEY — an account-level fault that no
      // amount of retrying fixes. A renter tapping "Find my address" again and
      // again because the copy promised it would come back is the product
      // lying to them politely.
      //
      // The reason is logged (never the key, never the URL that carries it) so
      // "address lookup is down" is diagnosable from the server rather than by
      // someone reproducing it with curl. The renter-facing wording drops the
      // promise and offers the one thing that actually helps.
      console.error("[address] provider error:", outcome.reason);
      return json(
        {
          addresses: [],
          error:
            "We can't look up addresses right now. This one's on us — please try again later.",
        },
        502,
      );
    case "ok":
      return json({ addresses: outcome.addresses.map(toAddressChoice) }, 200);
  }
}
