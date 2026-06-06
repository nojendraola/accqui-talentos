// Friendly labels for the research_category enum, plus a small bit of context
// per category. Kept in one place so the Intelligence dashboard and the
// Research view read renter problems with the same wording (British spelling).
import type { Database } from "@/lib/supabase/types";

export type ResearchCategory =
  Database["public"]["Enums"]["research_category"];

// Enum values in a sensible reading order — used to give empty categories a
// stable slot in views that want to show every problem area.
export const RESEARCH_CATEGORIES: ResearchCategory[] = [
  "deposit_disputes",
  "maintenance_issues",
  "scam_listings",
  "guarantor_problems",
  "property_condition",
  "bills_utilities",
  "move_in_problems",
  "move_out_problems",
  "agent_communication",
  "landlord_communication",
  "other",
];

export const RESEARCH_CATEGORY_LABELS: Record<string, string> = {
  deposit_disputes: "Deposit disputes",
  maintenance_issues: "Maintenance issues",
  scam_listings: "Scam listings",
  guarantor_problems: "Guarantor problems",
  property_condition: "Property condition",
  bills_utilities: "Bills & utilities",
  move_in_problems: "Move-in problems",
  move_out_problems: "Move-out problems",
  agent_communication: "Agent communication",
  landlord_communication: "Landlord communication",
  other: "Other",
};

export function researchCategoryLabel(category: string): string {
  return RESEARCH_CATEGORY_LABELS[category] ?? category;
}
