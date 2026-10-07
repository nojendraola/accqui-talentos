import Link from "next/link";
import { Menu } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { publicProductHref } from "@/lib/public-navigation";
import "./partner-showcase.css";

/** Native disclosure keeps every destination reachable without a mobile link wall. */
export function PublicRewardsNav({ memberHref, joinHref, current = false }: {
  memberHref?: string;
  joinHref?: string;
  current?: boolean;
}) {
  const destinations = [
    { label: "Rent rewards", href: publicProductHref("rewards", "/rent-rewards"), current },
    { label: "Events", href: publicProductHref("main", "/events") },
    { label: "For businesses", href: publicProductHref("rewards", "/partners") },
  ];
  const signIn = memberHref ?? publicProductHref("rewards", "/auth/signin?next=/app/discover");
  const join = joinHref ?? publicProductHref("rewards", "/auth/signup?next=/app/rent");
  return <nav className="market-nav market-nav--rewards" aria-label="Accqui Rent Rewards">
    <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
    <div className="market-nav__links">{destinations.map((item) => <Link key={item.label} href={item.href} aria-current={item.current ? "page" : undefined}>{item.label}</Link>)}</div>
    <div className="market-nav__actions">
      <Link href={signIn}>Sign in</Link>
      <Link className="market-button market-button--ink market-nav__join" href={join}>Join free</Link>
      <details className="market-nav__menu">
        <summary aria-label="Menu"><Menu size={21} aria-hidden /><span className="sr-only">Menu</span></summary>
        <div className="market-nav__mobile-links">{destinations.map((item) => <Link key={item.label} href={item.href} aria-current={item.current ? "page" : undefined}>{item.label}</Link>)}<Link href={join}>Join free</Link><Link href="/support">Help</Link></div>
      </details>
    </div>
  </nav>;
}
