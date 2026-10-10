import type { Metadata } from "next";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";
import { publicProductHref } from "@/lib/public-navigation";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;
export const metadata: Metadata = buildMetadata({
  title: "Accqui app availability",
  description: "Explore the planned Accqui pound-credit model and local partner information. Official app download links are pending.",
  path: "/waitlist",
});

export default function WaitlistPage() {
  // Preserve the historical giveaway implementation, but do not advertise a
  // draw without accepted promotion-specific terms or revive paused products.
  return <div className="marketplace"><PublicNav /><main className="accqui-route-state">
    <p className="market-kicker">A little more from your everyday</p>
    <h1>Your next local favourite starts here.</h1>
    <p>Explore local businesses and published offers while the Accqui app credit model is pending launch. Customer registration, rent verification, credit and purchases belong in the app when available. Earlier issued vouchers keep their applicable conditions.</p>
    <div className="market-actions">
      <Link className="market-button" href={publicProductHref("rewards", "/rent-rewards#get-the-app")}>App availability →</Link>
      <Link className="market-button market-button--line" href={publicProductHref("rewards", "/rent-rewards")}>Explore rent rewards</Link>
    </div>
  </main></div>;
}
