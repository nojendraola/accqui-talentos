// Admin "In progress" board — applicants who started but have NOT submitted.
//
// READ-ONLY by design. This page only SELECTs from `applicants` (draft rows)
// and `candidate_answers`; it performs no writes and imports nothing from the
// candidate-facing flow (no draft-actions, no submitApplication). It therefore
// cannot block, slow, duplicate, or corrupt a submission. Admin-only is already
// enforced by src/app/admin/layout.tsx (non-admins are redirected); reads go
// through the RLS-bound server client (is_admin()), like the main list page.
//
// Progress is INFERRED, with no schema change: the furthest step reached is
// max(candidate_answers.step) (1–6, the flow's legacyStep), and "last active"
// is the latest of the applicant row's updated_at and their newest answer.

import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { SCREENS } from "@/components/join/flow/screens";
import { LiveRefresh } from "@/components/admin/LiveRefresh";

export const dynamic = "force-dynamic"; // always reflect live draft state

// Step → chapter label + total, derived from the flow's own registry so the
// denominator ("of 6") never drifts from the real funnel.
const TOTAL_STEPS = Math.max(...SCREENS.map((s) => s.legacyStep));
const STEP_CHAPTERS: Record<number, string> = (() => {
  const m: Record<number, string> = {};
  for (const s of SCREENS) if (!(s.legacyStep in m)) m[s.legacyStep] = s.chapter;
  return m;
})();

function timeAgo(ms: number): string {
  if (!ms) return "—";
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 45) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${m === 1 ? "" : "s"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export default async function InProgressPage() {
  const supabase = await supabaseServer();

  const { data: drafts, error: draftsErr } = await supabase
    .from("applicants")
    .select("id, full_name, email, updated_at, email_verified_at")
    .eq("draft", true);

  // Answers for these drafts (only when there ARE drafts — avoids an empty .in()).
  const ids = (drafts ?? []).map((d) => d.id);
  const { data: answers } =
    ids.length > 0
      ? await supabase
          .from("candidate_answers")
          .select("applicant_id, step, updated_at")
          .in("applicant_id", ids)
      : { data: [] as { applicant_id: string; step: number; updated_at: string }[] };

  // Aggregate per applicant in JS (Supabase JS can't GROUP BY in one call).
  const agg = new Map<string, { furthest: number; count: number; lastAnswer: number }>();
  for (const a of answers ?? []) {
    const cur = agg.get(a.applicant_id) ?? { furthest: 0, count: 0, lastAnswer: 0 };
    cur.furthest = Math.max(cur.furthest, a.step ?? 0);
    cur.count += 1;
    const t = a.updated_at ? Date.parse(a.updated_at) : 0;
    if (t > cur.lastAnswer) cur.lastAnswer = t;
    agg.set(a.applicant_id, cur);
  }

  const rows = (drafts ?? [])
    .map((d) => {
      const a = agg.get(d.id);
      // Every draft has at least basics saved (step 1), so floor at 1.
      const furthestStep = a && a.furthest > 0 ? a.furthest : 1;
      const updatedMs = d.updated_at ? Date.parse(d.updated_at) : 0;
      return {
        id: d.id,
        name: (d.full_name ?? "").trim() || "Unnamed applicant",
        email: d.email,
        furthestStep,
        chapter: STEP_CHAPTERS[furthestStep] ?? "",
        answersFilled: a?.count ?? 0,
        verified: d.email_verified_at != null,
        lastActiveMs: Math.max(updatedMs, a?.lastAnswer ?? 0),
      };
    })
    .sort((x, y) => y.lastActiveMs - x.lastActiveMs);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          In progress
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {draftsErr
            ? "Couldn’t load in-progress applications."
            : `${rows.length} ${rows.length === 1 ? "applicant" : "applicants"} started but not yet submitted · updates live`}
        </p>
      </header>

      {/* Auto-refresh so the board reflects edits as applicants type. */}
      <LiveRefresh />

      {draftsErr ? (
        <div
          role="alert"
          className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
        >
          <strong>Couldn&apos;t load in-progress applications.</strong> The
          database read failed, so this board can&apos;t be shown right now.
          Reload to retry.
        </div>
      ) : rows.length === 0 ? (
        <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            No in-progress applications yet.
          </p>
        </section>
      ) : (
        <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                  <th scope="col" className="px-5 py-3 font-medium">Applicant</th>
                  <th scope="col" className="px-4 py-3 font-medium">Progress</th>
                  <th scope="col" className="hidden px-4 py-3 text-right font-medium sm:table-cell">Answers</th>
                  <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Email</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Last active</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {rows.map((r) => (
                  <tr key={r.id} className="group transition-colors hover:bg-[var(--brand-navy)]/[0.02]">
                    <td className="px-5 py-3.5">
                      <Link href={`/admin/applications/${r.id}`} className="block">
                        <span className="font-medium text-[var(--brand-ink-admin)] group-hover:text-[var(--brand-navy)]">
                          {r.name}
                        </span>
                        <span className="block truncate text-xs text-[var(--brand-gray-admin)] md:hidden">
                          {r.email}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-[var(--brand-ink-admin)]">
                      <span className="font-medium tabular-nums">
                        Step {r.furthestStep} of {TOTAL_STEPS}
                      </span>
                      {r.chapter && (
                        <span className="block text-xs text-[var(--brand-gray-admin)]">
                          {r.chapter}
                        </span>
                      )}
                    </td>
                    <td className="hidden px-4 py-3.5 text-right tabular-nums text-[var(--brand-gray-admin)] sm:table-cell">
                      {r.answersFilled}
                    </td>
                    <td className="hidden px-4 py-3.5 text-[var(--brand-gray-admin)] md:table-cell">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={[
                            "h-1.5 w-1.5 rounded-full",
                            r.verified ? "bg-emerald-500" : "bg-[var(--brand-gray-admin)]/40",
                          ].join(" ")}
                        />
                        {r.verified ? "Verified" : "Unverified"}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--brand-gray-admin)]">
                      {timeAgo(r.lastActiveMs)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Link
                        href={`/admin/applications/${r.id}`}
                        className="text-xs font-medium text-[var(--brand-navy)] underline underline-offset-2 hover:text-[var(--brand-gold)]"
                      >
                        View →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
