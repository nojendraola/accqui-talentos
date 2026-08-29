"use client";

// Last-resort boundary: this replaces the ROOT layout when the root layout
// itself (or something it renders before the segment boundary) throws. Because
// it stands in for the layout, it must render its own <html> and <body>, and it
// cannot rely on the Play CSS or fonts loaded by the real layout — so it is
// deliberately self-contained with inline styles only.
//
// This should almost never render; app/error.tsx catches the ordinary case.

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[global-error]", error);
  }, [error]);

  return (
    <html lang="en-GB">
      <body
        style={{
          margin: 0,
          minHeight: "100svh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#f6f6f8",
          color: "#111111",
          fontFamily:
            "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          padding: "24px",
        }}
      >
        <main style={{ maxWidth: "34rem", textAlign: "center" }}>
          <h1
            style={{
              fontSize: "clamp(28px, 6vw, 44px)",
              fontWeight: 700,
              letterSpacing: "-0.02em",
              margin: "0 0 12px",
            }}
          >
            Something went wrong.
          </h1>
          <p
            style={{
              fontSize: "17px",
              lineHeight: 1.55,
              color: "#6b675f",
              margin: "0 0 24px",
            }}
          >
            The page hit an unexpected error. Please try again.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              appearance: "none",
              cursor: "pointer",
              border: "2px solid #2d5bff",
              background: "#2d5bff",
              color: "#fff",
              fontSize: "15px",
              fontWeight: 700,
              padding: "13px 26px",
              borderRadius: "999px",
            }}
          >
            Try again
          </button>
          {error.digest ? (
            <p style={{ fontSize: "13px", color: "#918c82", marginTop: "20px" }}>
              Reference: <code>{error.digest}</code>
            </p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
