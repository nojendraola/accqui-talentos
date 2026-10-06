import { getPartnerPerformanceReport, isPartnerReportsEnabled, partnerPerformanceCsv } from "@/lib/rewards/partner-reports";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Vary": "Cookie, Origin", "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const fail = (status: number, message: string) => Response.json({ message }, { status, headers: privateHeaders });

async function boundedForm(request: Request): Promise<URLSearchParams | null> {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") return null;
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 1024)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return new URLSearchParams(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  } finally { reader.releaseLock(); }
}

export async function POST(request: Request): Promise<Response> {
  if (!isPartnerReportsEnabled()) return fail(503, "Reports are paused.");
  // Native form POST: require explicit same-origin browser provenance; no CORS grant.
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (origin !== new URL(request.url).origin || (site !== null && site !== "same-origin")) return fail(403, "Report download was not authorised.");
  try {
    const form = await boundedForm(request);
    if (!form || [...form.keys()].some(key => !["partner", "days"].includes(key))
      || form.getAll("partner").length !== 1 || form.getAll("days").length !== 1) return fail(400, "Choose a business and report period.");
    const result = await getPartnerPerformanceReport({ partner: form.get("partner"), days: form.get("days") });
    if (result.state !== "ready") {
      const status = { invalid: 400, unauthenticated: 401, forbidden: 403, disabled: 503, unavailable: 503 }[result.state];
      return fail(status, "The report could not be downloaded. Refresh the reports page and try again.");
    }
    return new Response(partnerPerformanceCsv(result.report), { headers: {
      ...privateHeaders, "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="accqui-partner-performance.csv"',
    } });
  } catch { return fail(503, "The report is unavailable. Try again in a moment."); }
}

// Do not generate exports through a link prefetch or Next's automatic GET-to-HEAD path.
export async function GET() { return fail(405, "Use the download button on the reports page."); }
export async function HEAD() { return new Response(null, { status: 405, headers: privateHeaders }); }
