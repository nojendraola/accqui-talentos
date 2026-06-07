// Shared chrome for every /auth/* page.
// Centred narrow column, accqui wordmark top-left, optional bottom-link slot.
// Pure server component — no client state needed at this level.

import Link from "next/link";
import type { ReactNode } from "react";

interface AuthShellProps {
  kicker: string;
  title: ReactNode;
  /** Optional sub-line under the H1. */
  lede?: ReactNode;
  children: ReactNode;
  /** Optional footer slot — usually "Don't have an account? Sign up" type links. */
  footer?: ReactNode;
}

export function AuthShell({ kicker, title, lede, children, footer }: AuthShellProps) {
  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main id="main" className="play-auth">
        <div className="play-auth__container">
          <header className="play-auth__topbar">
            <Link href="/" className="play-auth__brand" aria-label="Accqui — back to home">
              accqui<span className="play-auth__brand-dot">.</span>
            </Link>
            <Link href="/portal" className="play-auth__topbar-link">
              The portal &rarr;
            </Link>
          </header>

          <div className="play-auth__card">
            <p className="play-auth__kicker">{kicker}</p>
            <h1 className="play-auth__h1">{title}</h1>
            {lede ? <p className="play-auth__lede">{lede}</p> : null}

            <div className="play-auth__body">
              {children}
            </div>
          </div>

          {footer ? <div className="play-auth__footer">{footer}</div> : null}
        </div>
      </main>
    </div>
  );
}
