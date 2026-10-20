import type { Metadata } from "next";
import { RewardsEventsHomepage } from "@/components/marketing/rewards-home/RewardsEventsHomepage";
import { buildMetadata } from "@/lib/seo";

export const revalidate = 3600;
export const metadata: Metadata = buildMetadata({
  title: "Accqui Rent Rewards",
  description: "Explore local rewards and learn how eligible confirmed rent can earn Accqui Points, subject to verification and feature availability.",
  path: "/rewards",
});
export default function RewardsFeaturePage() { return <RewardsEventsHomepage />; }
