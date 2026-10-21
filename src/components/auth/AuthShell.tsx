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
import localFont from "next/font/local";
import { Logo } from "@/components/ui/Logo";
import { productSurface } from "@/lib/product-surface";
import { DEFAULT_NEXT } from "@/lib/auth/default-destination";
import { authShellContext } from "@/lib/auth/shell-context";

const archivo = localFont({
  "src": "../../app/fonts/archivo/Archivo-Variable.ttf",
  "variable": "--font-accqui-auth",
  "weight": "100 900",
  "style": "normal",
  "display": "swap",
  "adjustFontFallback": "Arial"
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
  nextPath?: string;
}

export function AuthShell({ title, subtitle, children, legalNote, nextPath = DEFAULT_NEXT }: AuthShellProps) {
  const story = authShellContext(productSurface(), nextPath);
  return (
    <div className={`dsgn-play ${archivo.variable}`}>
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-auth">
        <aside className="play-auth__story" aria-label={story.homeLabel}>
          <Link href={story.home} className="play-auth__story-logo" aria-label={`${story.homeLabel} home`}>
            <Logo variant="wordmark" tone="paper" size="lg" asLink={false} />
          </Link>

          <div className="play-auth__story-copy">
            <p className="play-auth__eyebrow">
              <span aria-hidden="true" /> {story.eyebrow}
            </p>
            <h2>{story.title}<br /><em>{story.emphasis}</em></h2>
            <p>{story.description}</p>
          </div>

          <div className="play-auth__product-preview" aria-hidden="true">
            <div className="play-auth__member-card">
              <div className="play-auth__member-topline">
                <Logo variant="wordmark" tone="paper" size="sm" asLink={false} />
                <span>{story.cardLabel}</span>
              </div>
              <div className="play-auth__member-copy">
                <small>{story.cardSmall}</small>
                <strong>{story.cardTitle}</strong>
              </div>
              <div className="play-auth__member-track"><span /></div>
            </div>

            <div className="play-auth__ticket-card">
              <span className="play-auth__ticket-label">{story.sideLabel}</span>
              <strong>{story.rewards ? <small>£</small> : null}{story.sideTitle}</strong>
              <span>{story.sideDescription}</span>
              <small>{story.sideSmall}</small>
            </div>

            {story.rewards ? <><span className="play-auth__coin play-auth__coin--one">A</span><span className="play-auth__coin play-auth__coin--two">A</span></> : null}
          </div>

          <p className="play-auth__story-note">
            {story.note}
          </p>
        </aside>

        <section className="play-auth__form-panel">
          <header className="play-auth__topbar">
            <Link href={story.home} className="play-auth__home-link">
              <span aria-hidden="true" className="play-auth__home-link__arrow">←</span>
              <span>Back to {story.homeLabel}</span>
            </Link>
          </header>

          <div className="play-auth__container">
            <div className="play-auth__hero">
              <Link href={story.home} className="play-auth__mobile-logo" aria-label={`${story.homeLabel} home`}>
                <Logo variant="wordmark" size="lg" asLink={false} />
              </Link>
              <p className="play-auth__form-kicker">{story.kicker}</p>
              <h1 className="play-auth__h1">{title}</h1>
              {subtitle ? <p className="play-auth__subtitle">{subtitle}</p> : null}
            </div>

            <div className="play-auth__body">{children}</div>

            {legalNote ? <p className="play-auth__legal">{legalNote}</p> : null}
          </div>
        </section>
      </main>
    </div>
  );
}
