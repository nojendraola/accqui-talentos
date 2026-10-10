import type { Metadata } from "next";
import { RewardsEventsHomepage } from "@/components/marketing/rewards-home/RewardsEventsHomepage";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;

export const metadata: Metadata = {
  ...buildMetadata({
    title: "Accqui Rent Rewards and Events",
    description:
      "Discover Accqui Rent Rewards and Events. Earn 5% of eligible verified rent, up to £100 credit per covered rent month, for participating-business discounts in the Accqui app.",
    path: "/",
  }),
  title: { absolute: "Accqui Rent Rewards and Events" },
};

export default function Page() {
  return <RewardsEventsHomepage />;
}
