// Confirmation page shown after a successful submit.
// This page TERMINATES the one-question-at-a-time apply flow, so it speaks
// the flow's visual language (not the editorial marketing one): flat neutral
// paper, Outfit headings at modest sizes, floating white cards with
// --shadow-card, a tinted info box, and the flat blue pill CTA into the
// portal. Celebration is kept (CSS-only confetti + SVG check mark — no
// emoji; the public surfaces are SVG-only).
// Pure Server Component for SEO. The flow pushes here once
// submitApplication() resolves ok.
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

// 40px circled check — the celebratory mark inside the tinted blob.
function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      width="40"
      height="40"
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="20" cy="20" r="17" stroke="currentColor" strokeWidth="2.5" />
      <path
        d="M13 20.5l4.6 4.6L27 15.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// 16px circled-i for the tinted info box (mirrors the flow helper).
function InfoIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="8" cy="8" r="6.6" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M8 7.4v3.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="8" cy="5" r="0.9" fill="currentColor" />
    </svg>
  );
}

export default function SubmittedPage() {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <PublicNav />
      <main id="main" className="play-done">
        <div className="play-done__col">
          {/* Celebratory burst — DOM-only, GPU-composited, reduced-motion safe */}
          <PlayConfetti count={36} />

          <div className="play-done__tag">
            <span className="play-done__tag-dot" aria-hidden="true" />
            Application received
          </div>

          <div className="play-done__mark" aria-hidden="true">
            <CheckIcon />
          </div>

          <h1 className="play-done__h1">
            You&apos;re <span className="play-done__h1-accent">in.</span>
          </h1>

          <p className="play-done__lede">
            Thank you. Your application has landed safely with us.
          </p>

          <section className="play-done__card" aria-label="What happens next">
            <h2 className="play-done__card-title">What happens next</h2>
            <p>
              A person on the team reads your application properly — we use AI
              tools to help us organise and summarise, but people make every
              decision — so it takes us a little time to do yours justice. If
              your story resonates, we&apos;ll be in touch to talk. Keep an eye
              on your inbox (a confirmation is on its way there too).
            </p>
            <p>
              There&apos;s nothing more you need to do for now. You can come back any
              time to check where things stand.
            </p>
          </section>

          {/* Move-in demo CTA — surfacing the product at peak intent.
              The candidate just bought into the mission; show them the product. */}
          <section className="play-done__card" aria-label="Try the product">
            <h2 className="play-done__card-title">Try the Move-in tool yourself</h2>
            <p>
              The renting-tech we&apos;re building, in your hands. Walk through the
              move-in demo on the homepage and seal your own record in under a
              minute.
            </p>
            <Link href="/#tools" className="play-btn play-btn-ghost play-btn--sm">
              See the demo{" "}
              <span className="play-btn__arrow" aria-hidden="true">→</span>
            </Link>
          </section>

          {/* Explicit sign-in vs sign-up disambiguation. Many applicants
              don't yet have a password — magic link works straight away
              with the email they applied with. */}
          <p className="play-done__info">
            <InfoIcon />
            <span>
              Use the same email you just applied with — we&apos;ll send you a
              magic link, no password needed.
            </span>
          </p>

          <div className="play-done__cta-row">
            {/* Routes to the sign-in form with ?next=/portal preserved so the
                candidate lands in their portal without the invisible
                /portal → /auth/signin redirect bounce. */}
            <Link href="/auth/signin?next=/portal" className="play-btn play-btn-primary">
              Sign in to your portal{" "}
              <span className="play-btn__arrow" aria-hidden="true">→</span>
            </Link>
            <Link href="/" className="play-btn play-btn-ghost">
              Back to home
            </Link>
          </div>

          <p className="play-done__foot">
            Thank you for wanting to help build something genuinely useful for
            tenants.
          </p>
        </div>
      </main>
    </div>
  );
}
