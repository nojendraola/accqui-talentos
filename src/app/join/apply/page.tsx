// Server-rendered entry point for the multi-step application.
// Default step is 1 (Basic info). Subsequent steps are reached via
// step query param or push state — handled by the client wizard.
import type { Metadata } from "next";
import { ApplicationWizard } from "@/components/join/ApplicationWizard";
import { buildMetadata } from "@/lib/seo";

// Phase 6 audit fix: title was "Apply to join — Accqui" which produced
// "Apply to join — Accqui · Accqui TalentOS" when combined with the
// root template (Accqui appeared twice). The template adds the brand
// suffix; the page title only needs the page-specific bit.
export const metadata: Metadata = buildMetadata({
  title: "Apply to join",
  description:
    "A six-step application — about you, what you've built, your renting story, and the community. Five minutes per step. No CV-speak.",
  path: "/join/apply",
});

export default function ApplyPage() {
  return <ApplicationWizard />;
}
