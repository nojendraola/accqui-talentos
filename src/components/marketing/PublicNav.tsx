// Shared platform navigation for focused public pages outside the homepage.
//
// Pure Server Component — uses the Logo component which is itself server-safe
// (no client hooks).

import Link from "next/link";
import { Logo } from "@/components/ui/Logo";

interface PublicNavProps {
  /** Optional: override the "Sign in" CTA label (e.g. "Portal" if signed-in). */
  signInLabel?: string;
  /** Optional: override the sign-in destination (defaults to the unified portal). */
  signInHref?: string;
  /** Optional: hide the sign-in link entirely (rare). */
  hideSignIn?: boolean;
}

export function PublicNav({
  signInLabel = "Sign in",
  signInHref = "/auth/signin?next=/portal",
  hideSignIn = false,
}: PublicNavProps) {
  return (
    <nav className="play-publicnav" aria-label="Site navigation">
      <div className="play-publicnav__inner">
        <Logo variant="lockup" size="sm" href="/" ariaLabel="Accqui platform home" hideMark />
        <div className="play-publicnav__links">
          <Link href="/app">Rewards</Link>
          <Link href="/partners">For partners</Link>
          <Link href="/review">Renter reviews</Link>
          <Link href="/story">Research</Link>
          <Link href="/careers">Careers</Link>
        </div>
        {!hideSignIn && (
          <Link href={signInHref} className="play-publicnav__signin">
            {signInLabel} <span aria-hidden>→</span>
          </Link>
        )}
      </div>
    </nav>
  );
}
