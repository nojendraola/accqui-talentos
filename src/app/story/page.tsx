// Server-rendered entry point for the anonymous "share your renting story"
// flow. No account, no name — the whole journey lives in StoryFlow and
// submits once, via the submitStory server action.
import type { Metadata } from "next";
import { StoryFlow } from "@/components/story/StoryFlow";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Share your renting story",
  description:
    "What has renting in the UK actually been like for you? Tell us anonymously — no account, no name needed. A person reads every story.",
  path: "/story",
});

export default function StoryPage() {
  return <StoryFlow />;
}
