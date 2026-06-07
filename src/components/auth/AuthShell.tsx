// Shared chrome for every /auth/* page.
// Centred narrow column; top-left lockup (icon + wordmark) acts as
// home link, top-right has a quiet portal link. Pure server component.

import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";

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
            <Logo variant="lockup" size="md" href="/" ariaLabel="Accqui — back to home" />
            {/* Top-right link removed in Phase 1: the previous "The portal →"
                link bounced signed-out visitors back to /auth/signin (circular).
                The Logo lockup on the left serves the home-escape role. The
                footer slot under the card surfaces the "create account /
                sign in instead" link contextually per page. */}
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
