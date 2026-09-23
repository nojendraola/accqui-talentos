import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import "./public-catalogue.css";

export default function PublicCatalogueLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="public-catalogue-shell">
      <a className="public-catalogue-skip" href="#public-catalogue-main">Skip to partner catalogue</a>
      <header className="public-catalogue-header">
        <Logo variant="wordmark" size="md" href="/rent-rewards" ariaLabel="Accqui Rent Rewards home" />
        <nav aria-label="Rewards navigation">
          <Link href="/discover">Partners</Link>
          <Link href="/rent-rewards">How points work</Link>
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
