import { productSurfaceFromEnv } from "@/lib/product-surface";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";

/** Independent release gate: draft documents never become assent by login. */
export function isMemberConsentFlowEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REWARDS_MEMBER_CONSENTS_ENABLED === "true"
    && productSurfaceFromEnv(env) === "rewards"
    && env.ACCQUI_BROWSER_IDENTITY_MODE === "identity-platform"
    && !REWARDS_POLICIES_REQUIRE_REVIEW;
}

/** Member-only navigation, not an authorisation or universal terms gate. */
export function memberConsentReturnPath(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048 || /[\\\x00-\x20\x7f]/.test(value)
    || !value.startsWith("/app") || value.startsWith("//")) return "/app";
  // Refuse ambiguity before URL normalisation can erase traversal segments.
  const rawPath = value.split(/[?#]/, 1)[0];
  if (/\/\/|%|(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath)) return "/app";
  try {
    const url = new URL(value, "https://rewards.example.test");
    if (url.origin !== "https://rewards.example.test" || url.hash
      || (url.pathname !== "/app" && !url.pathname.startsWith("/app/"))
      || /%|\.{2}/.test(url.pathname)
      || ["/app/preferences", "/app/account"].some((path) => url.pathname === path || url.pathname.startsWith(`${path}/`))) return "/app";
    return `${url.pathname}${url.search}`;
  } catch { return "/app"; }
}

export function memberConsentPostLoginPath(next: string, enabled: boolean): string {
  if (enabled && /\/\//.test(next.split(/[?#]/, 1)[0]) && next.startsWith("/app")) return "/app";
  if (!enabled || !/^\/app(?:\/|\?|$)/.test(next)
    || /^\/app\/(?:preferences|account)(?:\/|\?|$)/.test(next)) return next;
  return `/app/preferences?mode=onboarding&next=${encodeURIComponent(memberConsentReturnPath(next))}`;
}
