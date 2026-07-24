import type { Metadata } from "next";
import { WaitlistLanding } from "@/components/waitlist/WaitlistLanding";
import { buildMetadata } from "@/lib/seo";

// The site root is the renting-reviews waitlist landing. The full editorial
// marketing homepage moved to /home. All Play CSS modules (including
// waitlist.css) load once in the root layout, so this page only renders the
// landing composition.

export const metadata: Metadata = buildMetadata({
  title: "Join the waitlist + review your rent",
  description:
    "Rate and review your landlord, your property and your area, join the free waitlist, and enter the Diljit Dosanjh ticket giveaway. Anonymous, honest, and built from what renters actually live.",
  path: "/",
});

export default function Page() {
  return <WaitlistLanding />;
}
