// Server-rendered entry point for the multi-step application.
// Default step is 1 (Basic info). Subsequent steps are reached via
// step query param or push state — handled by the client wizard.
import type { Metadata } from "next";
import { ApplicationWizard } from "@/components/join/ApplicationWizard";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Apply to join — Accqui",
  description:
    "A six-step application — about you, what you've built, your renting story, and the community. Five minutes per step. No CV-speak.",
  path: "/join/apply",
});

export default function ApplyPage() {
  return <ApplicationWizard />;
}
