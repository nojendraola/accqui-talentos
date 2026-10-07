import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";
import { productHome, productSurface } from "@/lib/product-surface";
import { publicProductHref } from "@/lib/public-navigation";

export default function NotFound() {
  return <div className="marketplace">
    <a href="#main" className="market-skip">Skip to content</a>
    <PublicNav />
    <main id="main" className="accqui-route-state">
      <p className="market-kicker">Page not found</p>
      <span className="accqui-route-state__number" aria-hidden>404</span>
      <h1>Let’s find your next stop.</h1>
      <p>This link is unavailable. Use the navigation below, or contact support if you need help with an existing booking.</p>
      <div className="market-actions">
        <Link className="market-button" href={productHome(productSurface())}>Back to home →</Link>
        <Link className="market-button market-button--line" href={publicProductHref("main", "/events")}>Explore events</Link>
        <Link className="market-button market-button--line" href="/support">Get help</Link>
      </div>
    </main>
  </div>;
}
