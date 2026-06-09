// Server-rendered entry point for the multi-step application.
//
// Two flows during the rebuild:
//   - default: the new one-question-per-screen ApplicationFlow (FlowEngine)
//   - ?legacy=1: the old 6-step ApplicationWizard (kept until fully retired)
//
// ApplyEntry (client) reads the flag from the URL and renders the right one.
import type { Metadata } from "next";
import { ApplyEntry } from "@/components/join/ApplyEntry";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Apply to join",
  description:
    "Tell us about you, what you've built, and your renting story — one question at a time. No CV-speak.",
  path: "/join/apply",
});

export default function ApplyPage() {
  return <ApplyEntry />;
}
