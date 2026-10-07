"use client";
import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { browserProductSurface, productHome } from "@/lib/product-surface";

export default function ApplicationError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <main className="marketplace accqui-route-state">
    <Logo variant="wordmark" size="md" href={productHome(browserProductSurface())} />
    <p className="market-kicker">Please try again</p>
    <h1>We couldn’t load this page.</h1>
    <p>Your booking or account status hasn’t been confirmed here. If you were making a payment or redeeming an offer, check its status before repeating the action.</p>
    <div className="market-actions">
      <button className="market-button" type="button" onClick={retry}>Reload this page</button>
      <Link className="market-button market-button--line" href={productHome(browserProductSurface())}>Back to home</Link>
      <Link className="market-button market-button--line" href="/support">Contact support</Link>
    </div>
  </main>;
}
