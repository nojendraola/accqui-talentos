import type { Metadata } from "next";
import { DesignPlay } from "@/components/marketing/designs/DesignPlay";
import { buildMetadata } from "@/lib/seo";

// The marketing homepage lives at /home. The site root ("/") is the
// renting-reviews waitlist landing; this page keeps the full editorial
// site so nothing was lost in the move. All Play CSS modules are loaded
// once in the root layout — this page only renders the composition.

// Revalidate every hour — the homepage is pure static marketing copy.
// Next.js ISR will serve cached HTML and regenerate in the background.
export const revalidate = 3600;

// Phase 6 audit fix: homepage title bypasses the root layout's
// "%s · Accqui" template so the SERP shows the raw marketing headline as
// the page title (best for click-through). Made explicit via
// { absolute: ... } so future maintainers don't accidentally "fix" it
// back to the template.
export const metadata: Metadata = {
  ...buildMetadata({
    title: "Accqui: The renter intelligence platform",
    description:
      "Structured renter intelligence, AI-assisted talent operations, and accountable research workflows for the UK rental market.",
    path: "/home",
  }),
  title: {
    absolute: "Accqui: The renter intelligence platform",
  },
};

export default function Home() {
  return <DesignPlay />;
}
