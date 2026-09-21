// Where sign-in lands when no safe `next` was given.
//
// Production: "/portal", unchanged. Hosted Events staging has no Supabase
// service-role key by design, and /portal needs one, so every sign-in without a
// `next` landed on a 500 there (21 September 2026). Staging's build sets
// NEXT_PUBLIC_AUTH_DEFAULT_NEXT=/app/discover instead of acquiring the key.
//
// An exact allow-list, not a free-form setting: this value is a redirect
// target, and a configurable redirect target is an open redirect waiting for a
// typo. Anything other than a listed path (unset, empty, a near-miss, an
// absolute URL) keeps the production default.
//
// Inlined at BUILD time, so this module stays safe to bundle for the browser
// (safe-next.ts is used by a client component).

export const PRODUCTION_DEFAULT_NEXT = "/portal";

const PERMITTED_OVERRIDES: ReadonlySet<string> = new Set(["/app/discover"]);

export function resolveDefaultNext(configured: string | undefined): string {
  return typeof configured === "string" && PERMITTED_OVERRIDES.has(configured)
    ? configured
    : PRODUCTION_DEFAULT_NEXT;
}

export const DEFAULT_NEXT = resolveDefaultNext(process.env.NEXT_PUBLIC_AUTH_DEFAULT_NEXT);
