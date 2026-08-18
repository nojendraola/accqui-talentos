// The document malware-scanner callback. INTERNAL, Google-OIDC-authenticated.
//
// The Cloud Run scanner posts its verdict here with a Google-signed OIDC ID token
// bound to this endpoint's audience. We verify issuer, audience, expiry and
// signature (against Google's JWKS) and, if configured, the calling principal.
// Every authentication failure — unconfigured, malformed, wrong issuer/audience,
// expired, untrusted, unknown key — returns an IDENTICAL 401 so the endpoint is
// not an oracle. Replays are safe (terminal-state no-op); a conflicting verdict on
// a committed document is refused with 409.
//
// There are NO service-account JSON keys here: verification uses Google's PUBLIC
// keys. The endpoint stays dark (401) until an expected audience is configured.

import { verifyGoogleOidcToken } from "@/lib/property/document-oidc";
import { applyDocumentScanResult, type ScanVerdict } from "@/lib/property/document-scan";
import { isUuid } from "@/lib/property/documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const VERDICTS = new Set<ScanVerdict>(["CLEAN", "INFECTED", "ERROR"]);

export async function POST(request: Request): Promise<Response> {
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

  const verified = await verifyGoogleOidcToken(token);
  if (!verified.ok) {
    // One identical response for every auth failure — never an id/state oracle.
    return json({ error: "Not authorised." }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const { documentId, verdict } = (body ?? {}) as { documentId?: unknown; verdict?: unknown };
  if (!isUuid(documentId) || typeof verdict !== "string" || !VERDICTS.has(verdict as ScanVerdict)) {
    return json({ error: "Bad request." }, 400);
  }

  const result = await applyDocumentScanResult(documentId, verdict as ScanVerdict);
  if (!result.ok) {
    return json({ error: result.reason }, result.status);
  }
  return json({ ok: true, status: result.status, replayed: result.replayed }, 200);
}
