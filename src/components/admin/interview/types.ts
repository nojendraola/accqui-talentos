// Shared row types for the Interview Workspace components.
// Derived from the generated DB types to keep these focused and importable
// from client components without pulling in the entire Database type.

import type { Database } from "@/lib/supabase/types";

export type InterviewRow =
  Database["public"]["Tables"]["interviews"]["Row"];

export type ScorecardRow =
  Database["public"]["Tables"]["interview_scorecards"]["Row"];

// The decision values used by the DecisionDropdown.
// These map onto the admin's post-interview recommendation — separate from
// the interview_outcome enum which tracks what happened on the day.
export type InterviewDecision =
  | "move_to_next_stage"
  | "offer"
  | "waitlist"
  | "second_interview"
  | "keep_warm"
  | "not_selected"
  | "reject";

export const INTERVIEW_DECISIONS: InterviewDecision[] = [
  "move_to_next_stage",
  "offer",
  "waitlist",
  "second_interview",
  "keep_warm",
  "not_selected",
  "reject",
];

export const INTERVIEW_DECISION_LABELS: Record<InterviewDecision, string> = {
  move_to_next_stage: "Move to next stage",
  offer: "Offer",
  waitlist: "Waitlist",
  second_interview: "Needs second interview",
  keep_warm: "Keep warm",
  not_selected: "Not selected",
  reject: "Reject",
};

// Utility: coerce a jsonb field (stored as Json | null) to string[].
// The DB schema stores these as jsonb arrays; after serialisation they arrive
// as string[] | null, but we guard defensively in case of unexpected shapes.
export function coerceJsonbArray(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item : String(item)))
      .filter(Boolean);
  }
  return [];
}
