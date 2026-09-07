import type { Metadata } from "next";
import { GiveawayLanding } from "@/components/waitlist/GiveawayLanding";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;

export const metadata: Metadata = buildMetadata({
  title: "Join the Accqui waitlist",
  description:
    "Get early access to Accqui and enter our Diljit Dosanjh ticket giveaway. Follow @accqui.ai and tag two people to complete your entry.",
  path: "/waitlist",
});

export default function WaitlistPage() {
  return <GiveawayLanding />;
}
