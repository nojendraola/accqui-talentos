import { createHmac } from "node:crypto";

// A non-reversible, per-request IP fingerprint for abuse throttling on the
// anonymous review surfaces. HMAC (keyed) — NOT a plain hash — so a leaked
// column can't be brute-forced back to the source IP across the small IPv4
// space. We deliberately keep no raw IP.
//
// The key is a dedicated secret, REVIEW_IP_PEPPER, so rotating a leaked
// service-role credential doesn't silently re-namespace every stored hash (and
// so a leak of *this* value doesn't require rotating a database credential).
// It falls back to the service-role key — which the callers already require —
// so existing deployments keep working before the pepper is provisioned; set
// REVIEW_IP_PEPPER to decouple the two. It never falls back to a hardcoded
// constant: a guessable salt would make the hashes brute-forceable, the exact
// thing the HMAC exists to prevent.
export function clientIpHash(h: Headers): string {
  const raw = (
    h.get("x-nf-client-connection-ip") ??
    h.get("x-forwarded-for")?.split(",")[0] ??
    h.get("x-real-ip") ??
    ""
  )
    .trim()
    .toLowerCase();
  const key =
    process.env.REVIEW_IP_PEPPER ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    // Unreachable in the write path — every caller builds the service-role
    // client (which throws when its key is absent) before reaching here — but
    // fail closed rather than degrade to a guessable salt.
    throw new Error("REVIEW_IP_PEPPER or SUPABASE_SERVICE_ROLE_KEY must be set");
  }
  return createHmac("sha256", key).update(`review:${raw}`).digest("hex");
}
