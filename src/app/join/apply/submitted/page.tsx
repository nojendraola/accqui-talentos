// Confirmation page shown after a successful submit.
// Pure Server Component — no data fetching. The wizard pushes here once
// submitApplication() resolves ok.
import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "You're in",
  description: "Your application has been received.",
  path: "/join/apply/submitted",
});

export default function SubmittedPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-join">
        <div className="play-join__hero" style={{ textAlign: "center" }}>

          <div className="play-badge play-badge--lime">
            <span className="play-badge__dot" />
            Application received
          </div>

          <h1 className="play-join__h1" style={{ maxWidth: "none", marginTop: "24px" }}>
            You&apos;re{" "}
            <span className="play-join__h1-accent">in.</span>
          </h1>

          <p className="play-join__standfirst">
            Thank you. Your application has landed safely with us.
          </p>

          <div className="play-card play-card--muted" style={{ textAlign: "left", marginTop: "32px" }}>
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

          <div className="play-join__cta-row" style={{ justifyContent: "center", marginTop: "40px" }}>
            <Link href="/portal" className="play-btn play-btn-primary">
              Track your application →
            </Link>
            <Link href="/" className="play-btn play-btn-ghost">
              Back to home
            </Link>
          </div>

          <p className="play-join__standfirst" style={{ marginTop: "32px", fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.18em", fontWeight: 600 }}>
            Thank you for helping us fix renting in Britain
          </p>

        </div>
      </main>
    </div>
  );
}
