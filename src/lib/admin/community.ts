// Labels for community-side enums surfaced in the admin dashboards.
// Kept provider-neutral so admin presentation is not coupled to Supabase types.
import type { BetaTesterLevel } from "@/lib/community";

export type { BetaTesterLevel } from "@/lib/community";

// Human labels for the beta_tester_level enum (British spelling, calm tone).
export const BETA_LEVEL_LABELS: Record<string, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  founding_tester: "Founding tester",
} satisfies Record<BetaTesterLevel, string>;
