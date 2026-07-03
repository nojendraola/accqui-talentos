// Global 404. Next serves this for any unmatched URL (and for any notFound()
// thrown in a segment without its own not-found file), returning a real HTTP
// 404 status. Next 16 auto-injects <meta name="robots" content="noindex"> on
// 404 responses, so no manual noindex is needed here.
//
// It renders inside the root layout, so it inherits the <html>/<body>, fonts,
// the Play CSS, and JSON-LD. We only render the page body: open a .dsgn-play
// scope + reuse PublicNav so a dead link still lands on branded, on-message
// chrome instead of the bare framework default.
//
// Pure Server Component (the App Router default) — statically rendered, no data.

import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";

export default function NotFound() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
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
            Page not found
          </p>

          {/* Decorative numeral — the h1 below carries the meaning for
              assistive tech, so this is hidden from the accessibility tree. */}
          <div
            aria-hidden
            style={{
              fontFamily: "var(--font-display)",
              fontWeight: "var(--fw-bold)",
              fontSize: "clamp(96px, 22vw, 220px)",
              lineHeight: 1,
              letterSpacing: "-0.045em",
              color: "var(--ink)",
              margin: "var(--space-2) 0 var(--space-4)",
            }}
          >
            4<span style={{ color: "var(--blue)" }}>0</span>4
          </div>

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
            We can&apos;t find that page.
          </h1>

          <p
            style={{
              fontSize: "var(--fs-lede)",
              lineHeight: "var(--lh-body)",
              color: "var(--muted)",
              maxWidth: "42ch",
              margin: "var(--space-3) auto 0",
            }}
          >
            The link might be old, or the page may have moved. Nothing is broken
            on your side. Let&apos;s get you back to somewhere useful.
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
            <Link href="/" className="play-btn play-btn-primary">
              Back to home
              <span className="play-btn__arrow" aria-hidden>→</span>
            </Link>
            <Link href="/feedback" className="play-btn play-btn-ghost">
              See what we&apos;re building
            </Link>
          </div>

          <p
            style={{
              fontSize: "var(--fs-body-sm)",
              color: "var(--muted)",
              marginTop: "var(--space-4)",
            }}
          >
            Or{" "}
            <Link
              href="/story"
              style={{
                color: "var(--blue-ink)",
                textDecoration: "underline",
                textUnderlineOffset: "4px",
                textDecorationThickness: "1.5px",
                fontWeight: "var(--fw-medium)",
              }}
            >
              share your renting story
            </Link>
            .
          </p>
        </div>
      </main>
    </div>
  );
}
