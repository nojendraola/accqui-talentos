"use client";

// Root error boundary. The App Router renders this (inside the root layout, so
// fonts + Play CSS + JSON-LD are intact) whenever a Server or Client Component
// below throws during render. Without it, an uncaught error falls through to
// the framework default — unbranded, no recovery, and a risk of leaking a
// stack trace in a misconfigured deploy.
//
// Client Component by requirement (error boundaries must be client). We show a
// branded message and a `reset()` retry; the digest is surfaced quietly so a
// user can quote it in a support message. The real error is logged, never
// rendered.

import { useEffect } from "react";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Log the real error to the server console / monitoring, not to the user.
    console.error("[route-error]", error);
  }, [error]);

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">
        Skip to content
      </a>
      <PublicNav />
      <main
        id="main"
        style={{
          minHeight: "72svh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "var(--space-7) var(--section-px)",
        }}
      >
        <div style={{ maxWidth: "var(--prose-max)", textAlign: "center" }}>
          <p
            className="play-eyebrow"
            style={{ justifyContent: "center", marginInline: "auto" }}
          >
            Something went wrong
          </p>
          <h1
            style={{
              fontFamily: "var(--font-display)",
              fontSize: "var(--fs-h2)",
              fontWeight: "var(--fw-semibold)",
              letterSpacing: "var(--track-display)",
              lineHeight: "var(--lh-tight)",
              color: "var(--ink)",
              margin: 0,
            }}
          >
            That didn&apos;t load.
          </h1>
          <p
            style={{
              fontSize: "var(--fs-lede)",
              lineHeight: "var(--lh-body)",
              color: "var(--muted)",
              maxWidth: "44ch",
              margin: "var(--space-3) auto 0",
            }}
          >
            A hiccup on our side, not yours. Try again — and if it keeps
            happening, let us know.
          </p>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              justifyContent: "center",
              marginTop: "var(--space-5)",
            }}
          >
            <button
              type="button"
              onClick={reset}
              className="play-btn play-btn-primary"
            >
              Try again
              <span className="play-btn__arrow" aria-hidden>
                →
              </span>
            </button>
            <Link href="/" className="play-btn play-btn-ghost">
              Back to home
            </Link>
          </div>

          <p
            style={{
              fontSize: "var(--fs-body-sm)",
              color: "var(--muted)",
              marginTop: "var(--space-4)",
            }}
          >
            Still stuck? Write to{" "}
            <a
              href="mailto:hello@accqui.com"
              style={{
                color: "var(--blue-ink)",
                textDecoration: "underline",
                textUnderlineOffset: "4px",
              }}
            >
              hello@accqui.com
            </a>
            {error.digest ? (
              <>
                {" "}
                and quote reference{" "}
                <code style={{ fontFamily: "var(--font-mono)" }}>
                  {error.digest}
                </code>
                .
              </>
            ) : (
              "."
            )}
          </p>
        </div>
      </main>
    </div>
  );
}
