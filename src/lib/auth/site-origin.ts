// The canonical origin of this deployment, for server-side code.
//
// Extracted so the auth pages can hand an origin to safeNext(). They had no
// origin in scope, and the obvious source — getOrigin() in
// src/app/auth/actions.ts — cannot be shared: that module is "use server", so
// every export must be an async function and exporting a plain helper from it
// breaks the build.
//
// Deliberately NOT re-exported from safe-next.ts: that module is bundled for
// the browser (HashSessionHandler is a client component) and takes its origin
// as a parameter precisely so it never reads the environment.
//
// Note the fallback differs from /auth/callback/verify, which falls back to the
// REQUEST origin on purpose so an OAuth callback arriving on a Netlify deploy
// alias returns to that alias. Here there is no request to fall back to.

export function siteOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "https://accqui.com"
  );
}
