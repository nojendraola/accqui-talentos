// The single open-redirect gate for every `?next=` parameter in the auth flows.
//
// ── WHY ORIGIN COMPARISON, NEVER PREFIX RULES ───────────────────────────────
// Five hand-rolled copies of this check existed — the callback route, the two
// auth server actions, both auth pages and the hash handler — and each was
// written as a prefix test. Every one of them was defeated by a character its
// author had not thought of. The most recent version rejected "//evil.com" and
// still passed "/\evil.com". Measured:
//
//   new URL("/\\evil.com", "https://accqui.com").href === "https://evil.com/"
//
// because the URL parser treats a backslash as a slash for special schemes, so
// "/\" opens an authority exactly the way "//" does. One of the five did not
// even test for "//" — it gated on startsWith("/") alone.
//
// There is no blacklist of leading characters that survives this. The only
// durable question is the one the browser itself will ask when it follows the
// value: which ORIGIN does this actually resolve to? So we ask exactly that,
// and treat anything that is not our own origin as hostile.
//
// ── WHY IT RESOLVES TWICE ───────────────────────────────────────────────────
// Comparing the resolved origin ONCE is not sufficient. Measured:
//
//   new URL("/portal/../..//evil.com", "https://accqui.com")
//     .origin   === "https://accqui.com"   ← passes the origin check
//     .pathname === "//evil.com"           ← what we would have returned
//
// The ".." segments climb above the root and Node resolves the remainder as a
// path, so the origin check is satisfied while the path we hand back is
// protocol-relative. Every caller re-resolves our return value against that
// same origin — redirect(), router.push(), new URL(next, origin) — so
// returning "//evil.com" re-opens the redirect one frame later, from inside
// the helper that exists to close it. ("https://accqui.com//evil.com" reaches
// the same place without needing the "..".)
//
// The fix is deliberately NOT a "//" special case; that is the prefix mistake
// a third time. Instead we re-run the SAME origin test on the value we are
// about to return, and require it to be a fixed point. Two rounds converge:
// the first parse has already collapsed the "..", so a third round would be
// identical to the second.

import { DEFAULT_NEXT } from "./default-destination";

/**
 * Resolve a caller-supplied `next` into a path that is guaranteed to stay on
 * `origin`, falling back to DEFAULT_NEXT ("/portal" in production; see
 * default-destination.ts).
 *
 * Deliberately pure and env-free: HashSessionHandler is a client component, so
 * this module is bundled for the browser. The origin is a parameter rather
 * than a lookup so the browser passes window.location.origin and the server
 * passes the canonical site URL, with no environment access in between.
 */
export function safeNext(
  raw: string | null | undefined,
  origin: string,
  fallback = DEFAULT_NEXT,
): string {
  // typeof rather than a truthiness check alone: searchParams and server-action
  // arguments are untyped at runtime, so a non-string can arrive despite the
  // signature, and String(x) on it would invent a path.
  if (typeof raw !== "string" || raw === "") return fallback;

  let base: string;
  try {
    // Normalise the caller's origin as well. Callers pass NEXT_PUBLIC_SITE_URL,
    // a request origin, or window.location.origin, and any of those may carry a
    // trailing slash or a path. Comparing against the raw string would fail for
    // EVERY input, silently sending all legitimate redirects to the default — a
    // failure no attack test would ever catch.
    base = new URL(origin).origin;
  } catch {
    return fallback;
  }

  const path = sameOriginPath(raw, base);
  if (path === null) return fallback;

  // Second pass — see the header. The value we return must itself resolve back
  // to our origin, unchanged.
  return sameOriginPath(path, base) === path ? path : fallback;
}

/**
 * The resolved path of `candidate` if it lands on `base`, else null.
 * `base` must already be a normalised origin.
 */
function sameOriginPath(candidate: string, base: string): string | null {
  let resolved: URL;
  try {
    resolved = new URL(candidate, base);
  } catch {
    return null;
  }

  // Opaque-origin schemes (javascript:, data:) stringify their origin as the
  // literal "null", which can never equal a real origin — so they fall out here
  // rather than needing a scheme allowlist of their own.
  if (resolved.origin !== base) return null;

  // Query and fragment are preserved: an auth link may carry ?tab=… or a
  // #section anchor, and silently dropping them lands the user on the right
  // page in the wrong state.
  return resolved.pathname + resolved.search + resolved.hash;
}
