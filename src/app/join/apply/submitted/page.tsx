// Confirmation page shown after a successful submit.
// Renders the celebratory Play moment: confetti + "Sealed" stamp,
// timestamped record-style summary, the "what happens next" timeline,
// and the move-in demo CTA so the candidate can experience the product
// at peak intent. Pure Server Component for SEO (the burst is CSS-only).
// The wizard pushes here once submitApplication() resolves ok.
import Link from "next/link";

// Pure static content — revalidate once per day.
export const revalidate = 86400;
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";
import { PlayConfetti } from "@/components/ui/play/PlayConfetti";
import { PublicNav } from "@/components/marketing/PublicNav";

export const metadata: Metadata = buildMetadata({
  title: "You're in",
  description: "Your application has been received.",
  path: "/join/apply/submitted",
});

export default function SubmittedPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main" className="play-join">
        <div
          className="play-join__hero"
          style={{ textAlign: "center", position: "relative" }}
        >
          {/* Celebratory burst — DOM-only, GPU-composited, reduced-motion safe */}
          <PlayConfetti count={36} />

          {/* Wide brand lockup — premium "press release" moment for the
              candidate's biggest interaction. Sits above the sealed stamp
              so the page reads: brand → seal → headline → body. */}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              marginBottom: "28px",
              position: "relative",
              zIndex: 2,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-wide-720.png"
              alt="Accqui"
              width={320}
              height={160}
              style={{ display: "block", maxWidth: "min(320px, 70vw)", height: "auto" }}
            />
          </div>

          {/* Sealed stamp — visual punctuation that "your application is on the record" */}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              marginBottom: "20px",
              position: "relative",
              zIndex: 2,
            }}
          >
            <div className="play-sealed">
              <span className="play-sealed__label">Sealed</span>
              <span className="play-sealed__sub">Received</span>
            </div>
          </div>

          <div className="play-badge play-badge--lime" style={{ position: "relative", zIndex: 2 }}>
            <span className="play-badge__dot" />
            Application received
          </div>

          <h1
            className="play-join__h1"
            style={{ maxWidth: "none", marginTop: "24px", position: "relative", zIndex: 2 }}
          >
            You&apos;re{" "}
            <span className="play-join__h1-accent">in.</span>
          </h1>

          <p className="play-join__standfirst" style={{ position: "relative", zIndex: 2 }}>
            Thank you. Your application has landed safely with us.
          </p>

          <div
            className="play-card play-card--muted"
            style={{ textAlign: "left", marginTop: "32px", position: "relative", zIndex: 2 }}
          >
            <p style={{ fontSize: "17px", lineHeight: "1.65", marginBottom: "16px" }}>
              We read every single application ourselves — properly, not a keyword
              scan — so it takes us a little time to do yours justice. If your story
              resonates, we&apos;ll be in touch to talk. Keep an eye on your inbox
              (a confirmation is on its way there too).
            </p>
            <p style={{ fontSize: "17px", lineHeight: "1.65", margin: 0 }}>
              There&apos;s nothing more you need to do for now. You can come back any
              time to check where things stand.
            </p>
          </div>

          {/* Move-in demo CTA — surfacing the product at peak intent.
              The candidate just bought into the mission; show them the product. */}
          <div
            className="play-card"
            style={{
              textAlign: "left",
              marginTop: "20px",
              position: "relative",
              zIndex: 2,
              borderColor: "var(--blue)",
              background: "linear-gradient(180deg, rgba(45,91,255,0.04) 0%, var(--card) 60%)",
            }}
          >
            <p className="play-eyebrow" style={{ marginBottom: "10px" }}>
              See what you&apos;d build
            </p>
            <h2
              style={{
                fontSize: "clamp(20px, 2.4vw, 26px)",
                fontWeight: 800,
                letterSpacing: "-0.02em",
                lineHeight: 1.2,
                margin: "0 0 8px",
                color: "var(--ink)",
              }}
            >
              Try the Move-in tool yourself.
            </h2>
            <p
              style={{
                fontSize: "15.5px",
                lineHeight: 1.55,
                color: "var(--muted)",
                margin: "0 0 16px",
              }}
            >
              The renting-tech we&apos;re building, in your hands. Walk through the move-in
              demo on the homepage and seal your own record in under a minute.
            </p>
            <Link
              href="/#tools"
              className="play-btn play-btn-ghost play-btn--sm"
            >
              See the demo →
            </Link>
          </div>

          <div
            className="play-join__cta-row"
            style={{ justifyContent: "center", marginTop: "40px", position: "relative", zIndex: 2 }}
          >
            {/* Phase 2 audit fix: route the "Track your application" CTA
                directly to the sign-in form (with ?next=/portal preserved)
                so users don't bounce through the /portal redirect. The
                wording is explicit that they should use the same email they
                applied with — addresses the sign-in vs sign-up confusion
                surfaced in the audit. */}
            <Link href="/auth/signin?next=/portal" className="play-btn play-btn-primary">
              Track your application →
            </Link>
            <Link href="/" className="play-btn play-btn-ghost">
              Back to home
            </Link>
          </div>

          {/* Explicit sign-in vs sign-up disambiguation. Many applicants
              don't yet have a password — magic link works straight away
              with the email they applied with. */}
          <p
            style={{
              marginTop: 18,
              fontSize: 13.5,
              lineHeight: 1.55,
              color: "var(--muted)",
              maxWidth: 420,
              marginLeft: "auto",
              marginRight: "auto",
              position: "relative",
              zIndex: 2,
            }}
          >
            Use the same email you just applied with — we&apos;ll send you a
            magic link, no password needed.
          </p>

          <p
            className="play-join__standfirst"
            style={{
              marginTop: "32px",
              fontSize: "12px",
              textTransform: "uppercase",
              letterSpacing: "0.18em",
              fontWeight: 600,
              position: "relative",
              zIndex: 2,
            }}
          >
            Thank you for helping us fix renting in Britain
          </p>

        </div>
      </main>
    </div>
  );
}
