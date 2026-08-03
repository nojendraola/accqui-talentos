import { createHmac } from "node:crypto";

// A non-reversible, per-request IP fingerprint for abuse throttling on the
// anonymous review surfaces. HMAC (keyed) — NOT a plain hash — so a leaked
// column can't be brute-forced back to the source IP across the small IPv4
// space. The key is a server-only secret (the service-role key, always present
// where these run); if it ever rotates the only effect is a throttle-window
// reset. We deliberately keep no raw IP.
export function clientIpHash(h: Headers): string {
  const raw = (
    h.get("x-nf-client-connection-ip") ??
    h.get("x-forwarded-for")?.split(",")[0] ??
    h.get("x-real-ip") ??
    ""
  )
    .trim()
    .toLowerCase();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "review-abuse-key";
  return createHmac("sha256", key).update(`review:${raw}`).digest("hex");
}
