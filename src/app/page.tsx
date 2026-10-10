import type { Metadata } from "next";
import { RewardsEventsHomepage } from "@/components/marketing/rewards-home/RewardsEventsHomepage";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;

export const metadata: Metadata = {
  ...buildMetadata({
    title: "Accqui Rent Rewards and Events",
    description:
      "Explore Accqui Rent Rewards and Events. Planned app credit would award 5% of eligible verified rent, up to £100 per covered rent month, for approved local discounts. App availability is pending.",
    path: "/",
  }),
  title: { absolute: "Accqui Rent Rewards and Events" },
};

export default function Page() {
  return <RewardsEventsHomepage />;
}
