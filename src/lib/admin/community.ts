// Labels for community-side enums surfaced in the admin dashboards.
import type { Database } from "@/lib/supabase/types";

export type BetaTesterLevel =
  Database["public"]["Enums"]["beta_tester_level"];

// Human labels for the beta_tester_level enum (British spelling, calm tone).
export const BETA_LEVEL_LABELS: Record<string, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  founding_tester: "Founding tester",
};
