import type { Metadata } from "next";
import { WaitlistLanding } from "@/components/waitlist/WaitlistLanding";
import { buildMetadata } from "@/lib/seo";

// The site root is the renting-reviews waitlist landing. The full editorial
// marketing homepage moved to /home. All Play CSS modules (including
// waitlist.css) load once in the root layout, so this page only renders the
// landing composition.

export const metadata: Metadata = buildMetadata({
  title: "Review your rent",
  description:
    "Rate your landlord, letting agent, property and area. Submit an anonymous renter review and join the Accqui waitlist.",
  path: "/",
});

export default function Page() {
  return <WaitlistLanding />;
}
