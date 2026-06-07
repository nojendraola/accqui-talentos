import type { Metadata } from "next";
import { DesignPlay } from "@/components/marketing/designs/DesignPlay";
import { buildMetadata } from "@/lib/seo";

// All Play CSS modules are loaded once in the root layout. This page only
// needs to render the homepage composition.

// Revalidate every hour — the homepage is pure static marketing copy.
// Next.js ISR will serve cached HTML and regenerate in the background.
export const revalidate = 3600;

// Phase 6 audit fix: homepage title bypasses the root layout's
// "%s · Accqui TalentOS" template so the SERP shows the raw marketing
// headline as the page title (best for click-through). Made explicit
// via { absolute: ... } so future maintainers don't accidentally
// "fix" it back to the template.
export const metadata: Metadata = {
  ...buildMetadata({
    title: "Accqui — Renting in Britain is broken. We're fixing it.",
    description:
      "A movement, a method, and a tool — for the eleven million UK tenants who deserve better. Document your move-in, draft the letters that work, keep your tenancy on the record. Coming to Leeds, 2026.",
    path: "/",
  }),
  title: {
    absolute: "Accqui — Renting in Britain is broken. We're fixing it.",
  },
};

export default function Home() {
  return <DesignPlay />;
}
