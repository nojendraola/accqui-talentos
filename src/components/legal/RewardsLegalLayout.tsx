import { publicProductHref } from "@/lib/public-navigation";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";
import { LEGAL } from "@/lib/legal";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";

export function RewardsLegalLayout({ children }: { children: ReactNode }) {
  return <div className="marketplace accqui-legal">
    <a className="legal-skip" href="#legal-main">Skip to content</a>
    <nav className="market-nav" aria-label="Accqui policies navigation">
      <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
      <div className="market-nav__links"><Link href={publicProductHref("rewards", "/rent-rewards")}>Rent rewards</Link><Link href={publicProductHref("main", "/events")}>Events</Link><Link href="/legal">Policies</Link></div>
      <div className="market-nav__actions"><Link className="market-button market-button--ink" href={publicProductHref("rewards", "/rent-rewards#get-the-app")}>App availability</Link></div>
    </nav>
    <main id="legal-main" className="legal-main" tabIndex={-1}>
      {REWARDS_POLICIES_REQUIRE_REVIEW ? <aside className="legal-review" aria-label="Policy review status">Policy preview · prepared for review, not a replacement for existing published terms. Company details and core product choices are confirmed; retention enforcement, supplier arrangements and final policy review remain outstanding.</aside> : null}
      {children}
    </main>
    <footer className="market-footer"><Logo variant="wordmark" size="sm" href="/" /><div><Link href="/legal">All policies</Link><Link href="/legal/company-information">Company information</Link><Link href="/legal/privacy">Privacy</Link><Link href="/legal/terms">Terms</Link><Link href="/cookies">Cookie settings</Link><Link href="/refunds">Refunds</Link><a href="mailto:support@accqui.com">Support</a></div><p>{LEGAL.legalName} · Company details on the linked Company Information page.</p></footer>
  </div>;
}
