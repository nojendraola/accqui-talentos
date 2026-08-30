// Minimal top-bar for public Play pages that don't have HeroPlay's full nav
// (i.e. everything except the homepage). Logo on the left → /, "Sign in"
// link on the right → /careers#signin. Sticky. Two elements, no hamburger
// needed — works on every viewport.
//
// Mounted on: /join, /join/apply/submitted, /community, /community/[postId],
// /feedback, /beta, /privacy. The application wizard injects its own variant
// because StepProgress already occupies the top.
//
// Pure Server Component — uses the Logo component which is itself server-safe
// (no client hooks).

import Link from "next/link";
import { Logo } from "@/components/ui/Logo";

interface PublicNavProps {
  /** Optional: override the "Sign in" CTA label (e.g. "Portal" if signed-in). */
  signInLabel?: string;
  /** Optional: override the sign-in destination (defaults to /careers#signin). */
  signInHref?: string;
  /** Optional: hide the sign-in link entirely (rare). */
  hideSignIn?: boolean;
}

export function PublicNav({
  signInLabel = "Sign in",
  // Sign-in is reached through the Careers hub (/careers), which is the
  // site's front door — so the public top-bar routes "Sign in" to the hub's
  // sign-in anchor rather than straight to /auth/signin.
  signInHref = "/careers#signin",
  hideSignIn = false,
}: PublicNavProps) {
  return (
    <nav className="play-publicnav" aria-label="Site navigation">
      <div className="play-publicnav__inner">
        <Logo variant="lockup" size="sm" href="/" ariaLabel="Accqui, home" hideMark />
        {!hideSignIn && (
          <Link href={signInHref} className="play-publicnav__signin">
            {signInLabel} <span aria-hidden>→</span>
          </Link>
        )}
      </div>
    </nav>
  );
}
