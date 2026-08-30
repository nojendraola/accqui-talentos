import type { Metadata } from "next";
import { WaitlistLanding } from "@/components/waitlist/WaitlistLanding";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Review your rent",
  description:
    "Rate your landlord, letting agent, property and area. Submit an anonymous renter review and join the Accqui waitlist.",
  path: "/review",
});

export default function ReviewPage() {
  return <WaitlistLanding />;
}
