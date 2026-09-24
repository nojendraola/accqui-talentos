// Shared platform navigation for focused public pages outside the homepage.
//
// Pure Server Component — uses the Logo component which is itself server-safe
// (no client hooks).

import Link from "next/link";
import { connection } from "next/server";
import { Logo } from "@/components/ui/Logo";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";

interface PublicNavProps {
  /** Optional: override the "Sign in" CTA label (e.g. "Portal" if signed-in). */
  signInLabel?: string;
  /** Optional: override the sign-in destination (defaults to the unified portal). */
  signInHref?: string;
  /** Optional: hide the sign-in link entirely (rare). */
  hideSignIn?: boolean;
}

export async function PublicNav({
  signInLabel = "Sign in",
  signInHref = "/auth/signin?next=/app",
  hideSignIn = false,
}: PublicNavProps) {
  await connection();
  const eventsEnabled = isEventsSurfaceEnabled();

  return (
    <nav className="play-publicnav" aria-label="Site navigation">
      <div className="play-publicnav__inner">
        <Logo variant="wordmark" size="sm" href="/" ariaLabel="Accqui home" />
        <div className="play-publicnav__links">
          <Link href="/rent-rewards">Rent Rewards</Link>
          <Link href="/discover">Discover</Link>
          {eventsEnabled && <Link href="/events">Events</Link>}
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
