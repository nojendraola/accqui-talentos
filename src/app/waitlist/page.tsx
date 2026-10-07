import type { Metadata } from "next";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";
import { publicProductHref } from "@/lib/public-navigation";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;
export const metadata: Metadata = buildMetadata({
  title: "Join Accqui",
  description: "Discover Accqui Rent Rewards and local partner offers. Join the Rewards platform with its own free account.",
  path: "/waitlist",
});

export default function WaitlistPage() {
  // Preserve the historical giveaway implementation, but do not advertise a
  // draw without accepted promotion-specific terms or revive paused products.
  return <div className="marketplace"><PublicNav /><main className="accqui-route-state">
    <p className="market-kicker">A little more from your everyday</p>
    <h1>Your next local favourite starts here.</h1>
    <p>Explore local businesses and their published offers, or create your free Accqui Rewards account. Rent verification is required for new online offer redemptions; existing vouchers keep their original terms.</p>
    <div className="market-actions">
      <Link className="market-button" href={publicProductHref("rewards", "/auth/signup?next=/app")}>Join Rent Rewards →</Link>
      <Link className="market-button market-button--line" href={publicProductHref("rewards", "/rent-rewards")}>Discover local offers</Link>
    </div>
  </main></div>;
}
