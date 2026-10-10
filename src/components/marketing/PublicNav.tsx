import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { publicProductHref } from "@/lib/public-navigation";
import { productHome, productSurface } from "@/lib/product-surface";

interface PublicNavProps {
  signInLabel?: string;
  /** Optional same-product sign-in destination. */
  signInHref?: string;
  hideSignIn?: boolean;
}

export function PublicNav({ signInLabel, signInHref, hideSignIn = false }: PublicNavProps) {
  const surface = productSurface();
  const defaultSignIn = surface === "rewards" ? "/rent-rewards#get-the-app" : publicProductHref("careers", "/auth/signin?next=/portal");
  return <nav className="market-nav accqui-public-nav" aria-label="Site navigation">
    <Logo variant="wordmark" size="sm" href={productHome(surface)} ariaLabel="Accqui home" />
    <div className="market-nav__links">
      <Link href={publicProductHref("rewards", "/rent-rewards")}>Rewards</Link>
      <Link href={publicProductHref("main", "/events")}>Events</Link>
      <Link href={publicProductHref("rewards", "/partners")}>For partners</Link>
      <Link href={publicProductHref("main", "/review")}>Renter reviews</Link>
      <Link href={publicProductHref("careers", "/careers")}>Careers</Link>
    </div>
    <div className="market-nav__actions">{!hideSignIn && <Link href={signInHref ?? defaultSignIn} className="market-button market-button--line">{signInLabel ?? (surface === "rewards" ? "App availability" : "Sign in")} <span aria-hidden>→</span></Link>}</div>
  </nav>;
}
