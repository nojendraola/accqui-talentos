/**
 * Cross-site request refusal for Rewards route handlers that change state.
 *
 * Server Actions get Next's built-in Origin check; route handlers do not. A
 * request must (a) carry a custom header, which a cross-origin page cannot
 * send without a CORS preflight this app never grants, and (b) when the
 * browser reports provenance, report it as same-origin.
 */
export const REWARDS_REQUEST_HEADER = "x-accqui-rewards";

export function isSameOriginRewardsRequest(request: Request): boolean {
  if (request.headers.get(REWARDS_REQUEST_HEADER) !== "1") return false;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host");
  return Boolean(host) && originHost === host;
}
