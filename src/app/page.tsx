import type { Metadata } from "next";
import { RewardsEventsHomepage } from "@/components/marketing/rewards-home/RewardsEventsHomepage";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;

export const metadata: Metadata = {
  ...buildMetadata({
    title: "Accqui Rent Rewards and Events",
    description:
      "Verify eligible rent payments, earn confirmed Accqui Points and use them with local partners or towards event tickets.",
    path: "/",
  }),
  title: { absolute: "Accqui Rent Rewards and Events" },
};

export default function Page() {
  return <RewardsEventsHomepage />;
}
