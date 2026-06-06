// Research — Server Component stub with a quick aggregate: research_responses
// counted by category, rendered as a simple bar list. Full research tooling
// comes in the next phase.
import type { Metadata } from "next";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Research" };

// Tidy human labels for the research_category enum.
const CATEGORY_LABELS: Record<string, string> = {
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

export default async function ResearchPage() {
  const supabase = await supabaseServer();

  const { data } = await supabase
    .from("research_responses")
    .select("category");

  // Aggregate counts by category in app code (small dataset, no view needed).
  const counts = new Map<string, number>();
  for (const row of data ?? []) {
    counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const max = sorted.length > 0 ? sorted[0][1] : 0;
  const total = sorted.reduce((sum, [, n]) => sum + n, 0);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Research
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {total} research {total === 1 ? "response" : "responses"} so far. Deeper
          analysis tooling is coming in the next phase.
        </p>
      </header>

      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <h2 className="mb-5 text-sm font-semibold text-[var(--brand-navy)]">
          Responses by category
        </h2>
        {sorted.length === 0 ? (
          <p className="text-sm text-[var(--brand-gray-admin)]">
            No research responses yet.
          </p>
        ) : (
          <ul className="space-y-3">
            {sorted.map(([category, count]) => (
              <li key={category}>
                <div className="mb-1 flex items-center justify-between text-sm">
                  <span className="text-[var(--brand-ink-admin)]">
                    {CATEGORY_LABELS[category] ?? category}
                  </span>
                  <span className="tabular-nums text-[var(--brand-gray-admin)]">
                    {count}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--brand-navy)]/5">
                  <div
                    className="h-full rounded-full bg-[var(--brand-gold)]"
                    style={{ width: `${max > 0 ? (count / max) * 100 : 0}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
