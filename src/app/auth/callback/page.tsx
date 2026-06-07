// Auth callback page — renders an instant branded "Signing you in…" screen
// so users see accqui.com content immediately instead of a blank tab.
//
// Flow:
//   1. Supabase email link → /auth/callback?code=…&next=/portal
//   2. This page renders branded HTML *synchronously* (no DB call needed).
//   3. An inline <script> immediately calls window.location.replace() to
//      forward the full query string to /auth/callback/verify, which does
//      the real Supabase code exchange and final redirect.
//
// Why not use a route handler directly?
//   A route handler returns a blank 307 — the browser shows an empty tab
//   during the Supabase code-exchange round-trip (~300-600ms). This page
//   masks that latency with an immediate branded render.
import type { Metadata } from "next";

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
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 20,
        background: "#0c1f2e",
        color: "#f5f0e8",
      }}
    >
      {/* Brand mark */}
      <div
        style={{
          fontSize: 22,
          fontWeight: 800,
          letterSpacing: "-0.02em",
        }}
      >
        accqui
        <span style={{ color: "#c9a84c" }}>.</span>
      </div>

      {/* Pulsing dot */}
      <span
        aria-hidden="true"
        style={{
          display: "block",
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: "#c9a84c",
          animation: "pulse 1.2s ease-in-out infinite",
        }}
      />

      <p
        style={{
          fontSize: 14,
          opacity: 0.6,
          letterSpacing: "0.01em",
        }}
      >
        Signing you in…
      </p>

      {/* Inline keyframes — needed for the pulse animation */}
      {/* eslint-disable-next-line react/no-unknown-property */}
      <style>{`@keyframes pulse{0%,100%{opacity:.5}50%{opacity:1}}`}</style>

      {/* JS redirect — fires immediately after parse, before React hydrates.
          window.location.replace avoids adding to history (like a 302). */}
      <script
        dangerouslySetInnerHTML={{
          __html: `window.location.replace(${JSON.stringify(verifyUrl)})`,
        }}
      />
    </div>
  );
}
