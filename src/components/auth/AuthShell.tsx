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
}

export function AuthShell({ title, subtitle, children, legalNote }: AuthShellProps) {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-auth">
        <div className="play-auth__container">
          {/* Top-left: subtle Home link (Resend pattern) */}
          <header className="play-auth__topbar">
            <Link href="/home" className="play-auth__home-link">
              <span aria-hidden="true" className="play-auth__home-link__arrow">←</span>
              <span>Home</span>
            </Link>
          </header>

          {/* Centred brand mark + headline */}
          <div className="play-auth__hero">
            <div className="play-auth__brand-mark" aria-hidden="true">
              {/* New app-icon mark (flattened square → clean rounded chip). */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/apple-touch-icon.png" alt="" width={64} height={64} style={{ display: "block", width: 64, height: 64 }} />
            </div>
            <h1 className="play-auth__h1">{title}</h1>
            {subtitle ? <p className="play-auth__subtitle">{subtitle}</p> : null}
          </div>

          {/* Form */}
          <div className="play-auth__body">{children}</div>

          {/* Legal note (small, muted, centred) */}
          {legalNote ? <p className="play-auth__legal">{legalNote}</p> : null}
        </div>
      </main>
    </div>
  );
}
