// Shared chrome for every /auth/* page.
//
// Resend-style centred hero (replaces the previous card-based layout):
//   - Subtle "← Home" link top-left
//   - Centred brand mark above the headline
//   - H1 + optional one-line subtitle (usually a "Sign up" / "Sign in instead" link)
//   - Form body (any children — usually <SignInForm /> etc.)
//   - Optional legal note at the bottom (Terms + Privacy)
//
// Pure server component (the Logo doesn't need client interactivity here).
// Pages pass new props (title/subtitle/children/legalNote); the old
// kicker/lede/footer shape was retired with this redesign.

import type { ReactNode } from "react";
import Link from "next/link";
import { Archivo } from "next/font/google";
import { Logo } from "@/components/ui/Logo";

const archivo = Archivo({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-accqui-auth",
});

interface AuthShellProps {
  /** H1 — usually "Sign in to accqui." or "Pick a new password." etc. */
  title: ReactNode;
  /**
   * Single line under the H1 — usually a "Don't have an account? Sign up." link.
   * Optional — omit on the reset page where no cross-link makes sense.
   */
  subtitle?: ReactNode;
  /** The form. */
  children: ReactNode;
  /**
   * Legal note at the bottom — usually Terms + Privacy links.
   * Optional — sensible default in signin/signup, omitted on forgot/reset.
   */
  legalNote?: ReactNode;
  destination?: { label: string; detail: string } | null;
}

export function AuthShell({ title, subtitle, children, legalNote, destination }: AuthShellProps) {
  return (
    <div className={`dsgn-play ${archivo.variable}`}>
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-auth">
        <aside className="play-auth__story" aria-label="What Accqui unlocks">
          <Link href="/" className="play-auth__story-logo" aria-label="Accqui home">
            <Logo variant="wordmark" tone="paper" size="lg" asLink={false} />
          </Link>

          <div className="play-auth__story-copy">
            <p className="play-auth__eyebrow">
              <span aria-hidden="true" /> Rent rewards + events
            </p>
            <h2>Your rent.<br /><em>More possibilities.</em></h2>
            <p>
              Earn points on eligible rent, use them with local partners and
              put them towards event tickets—with £0 Accqui booking fees.
            </p>
          </div>

          <div className="play-auth__product-preview" aria-hidden="true">
            <div className="play-auth__member-card">
              <div className="play-auth__member-topline">
                <Logo variant="wordmark" tone="paper" size="sm" asLink={false} />
                <span>MEMBER</span>
              </div>
              <div className="play-auth__member-copy">
                <small>Rent status</small>
                <strong>Points confirmed</strong>
              </div>
              <div className="play-auth__member-track"><span /></div>
            </div>

            <div className="play-auth__ticket-card">
              <span className="play-auth__ticket-label">EVENT BOOKING</span>
              <strong><small>£</small>0</strong>
              <span>Accqui booking fee</span>
              <small>Ticket price still applies</small>
            </div>

            <span className="play-auth__coin play-auth__coin--one">A</span>
            <span className="play-auth__coin play-auth__coin--two">A</span>
          </div>

          <p className="play-auth__story-note">
            Points are for eligible rewards and tickets, not cash withdrawal.
          </p>
        </aside>

        <section className="play-auth__form-panel">
          <header className="play-auth__topbar">
            <Link href="/" className="play-auth__home-link">
              <span aria-hidden="true" className="play-auth__home-link__arrow">←</span>
              <span>Back to Accqui</span>
            </Link>
          </header>

          <div className="play-auth__container">
            <div className="play-auth__hero">
              <Link href="/" className="play-auth__mobile-logo" aria-label="Accqui home">
                <Logo variant="wordmark" size="lg" asLink={false} />
              </Link>
              <p className="play-auth__form-kicker">Your Accqui account</p>
              <h1 className="play-auth__h1">{title}</h1>
              {subtitle ? <p className="play-auth__subtitle">{subtitle}</p> : null}
              {destination ? (
                <div className="play-auth__destination" role="note">
                  <span>After you continue</span>
                  <strong>{destination.label}</strong>
                  <p>{destination.detail}</p>
                </div>
              ) : null}
            </div>

            <div className="play-auth__body">{children}</div>

            {legalNote ? <p className="play-auth__legal">{legalNote}</p> : null}
          </div>
        </section>
      </main>
    </div>
  );
}
