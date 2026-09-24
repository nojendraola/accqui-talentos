import Link from "next/link";
import { connection } from "next/server";
import { Logo } from "@/components/ui/Logo";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
import "./public-catalogue.css";

export default async function PublicCatalogueLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  const eventsEnabled = isEventsSurfaceEnabled();

  return (
    <div className="dsgn-play public-catalogue-shell">
      <a className="public-catalogue-skip" href="#public-catalogue-main">Skip to partner catalogue</a>
      <header className="public-catalogue-header">
        <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
        <nav aria-label="Rewards navigation">
          <Link href="/discover">Partners</Link>
          {eventsEnabled && <Link href="/events">Events</Link>}
          <Link href="/rent-rewards">Rent Rewards</Link>
          <Link href="/partners">For businesses</Link>
          <Link href="/auth/signin?next=/app">Sign in</Link>
          <Link className="public-catalogue-header__cta" href="/auth/signup?next=/app">Join free</Link>
        </nav>
      </header>
      <main id="public-catalogue-main">{children}</main>
      <footer className="public-catalogue-footer">
        <span>Accqui Rent Rewards</span>
        <nav aria-label="Legal and support"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></nav>
      </footer>
    </div>
  );
}
