// Auth callback page — renders an instant branded "Signing you in…" screen
// so users see accqui.com content immediately instead of a blank tab.
//
// Now uses the Play design system (paper / ink / blue) to match the rest of
// the public + auth surface. Previously rendered in Navy/Gold (admin palette)
// which felt jarring during the most-frequent auth transition.
//
// Flow:
//   1. Supabase email link → /auth/callback?code=…&next=/portal
//   2. This page renders branded HTML *synchronously* (no DB call needed).
//   3. An inline <script> immediately calls window.location.replace() to
//      forward the full query string to /auth/callback/verify, which does
//      the real Supabase code exchange and final redirect.
//
// The fallback <a href> at the bottom is for users with JS disabled or where
// the immediate redirect fails — keeps them un-stranded.
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Signing you in…",
  robots: { index: false, follow: false },
};

// Must be dynamic — params include a one-time code.
export const dynamic = "force-dynamic";

export default async function AuthCallbackPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;

  // Re-build the query string to pass through to the verify handler.
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string") qs.set(k, v);
    else if (Array.isArray(v)) qs.set(k, v[0] ?? "");
  }
  const verifyUrl = `/auth/callback/verify?${qs.toString()}`;

  return (
    <div className="dsgn-play">
      <main
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 20,
          background: "var(--paper)",
          color: "var(--ink)",
          padding: "32px 20px",
        }}
      >
        {/* Brand mark — icon + wordmark lockup, on-brand with the rest of
            the public + auth surface. */}
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            marginBottom: 8,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon.svg"
            alt=""
            aria-hidden
            width={32}
            height={32}
            style={{ display: "block", borderRadius: 7 }}
          />
          <span
            style={{
              fontSize: 22,
              fontWeight: 800,
              letterSpacing: "-0.02em",
              color: "var(--ink)",
            }}
          >
            accqui
            <span style={{ color: "var(--blue)" }}>.</span>
          </span>
        </div>

        {/* Pulsing dot — Play blue */}
        <span
          aria-hidden="true"
          className="play-bootstrap-dot"
          style={{
            display: "block",
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: "var(--blue)",
          }}
        />

        <p
          role="status"
          aria-live="polite"
          style={{
            fontSize: 14,
            color: "var(--muted)",
            letterSpacing: "0.01em",
            margin: 0,
          }}
        >
          Signing you in…
        </p>

        {/* No-JS / failed-redirect fallback — keeps users un-stranded.
            Only visible if the inline script doesn't fire within ~3s. */}
        <noscript>
          <a
            href={verifyUrl}
            style={{
              fontSize: 13,
              color: "var(--blue)",
              textDecoration: "underline",
              textUnderlineOffset: 4,
              fontWeight: 700,
            }}
          >
            Continue manually →
          </a>
        </noscript>
        <Link
          href="/"
          style={{
            position: "fixed",
            bottom: 28,
            fontSize: 12,
            color: "var(--muted)",
            opacity: 0.7,
            letterSpacing: "0.04em",
            textDecoration: "underline",
            textUnderlineOffset: 4,
          }}
        >
          Go to home
        </Link>

        {/* JS redirect — fires immediately after parse, before React hydrates.
            window.location.replace avoids adding to history (like a 302).

            Bug fix: when Supabase uses IMPLICIT flow (tokens returned in URL
            hash like #access_token=...&refresh_token=...), redirecting to the
            /auth/callback/verify route handler would DROP the hash. The
            server-side handler can't read fragments anyway, so the session
            would be lost and the user got bounced to /auth/signin.

            Solution: detect hash tokens and SKIP the redirect.
            HashSessionHandler (mounted globally in the root layout) will
            hydrate, read the hash, call supabase.auth.setSession, then
            navigate to ?next=… cleanly. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(()=>{try{if(window.location.hash&&/access_token=/.test(window.location.hash))return;window.location.replace(${JSON.stringify(verifyUrl)});}catch{}})()`,
          }}
        />
      </main>
    </div>
  );
}
