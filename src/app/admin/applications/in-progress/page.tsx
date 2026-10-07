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

import { supabaseServer } from "@/lib/supabase/server";
import { SCREENS } from "@/components/join/flow/screens";
import { LiveRefresh } from "@/components/admin/LiveRefresh";
import { messagingRepository } from "@/lib/messaging";
import { singleParam, type AdminSearchParams } from "@/lib/admin/applications-query";
import {
  InProgressFollowUp,
  type InProgressRow,
} from "@/components/admin/InProgressFollowUp";

export const dynamic = "force-dynamic"; // always reflect live draft state

// Total steps, derived from the flow's own registry so the denominator
// ("of 6") never drifts from the real funnel.
const TOTAL_STEPS = Math.max(...SCREENS.map((s) => s.legacyStep));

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

// Exact local timestamp for the "Last follow-up" column, e.g. "15 Jun 2026, 23:18".
const EXACT_FMT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
function formatExact(ms: number): string {
  return ms ? EXACT_FMT.format(new Date(ms)) : "—";
}

export default async function InProgressPage({ searchParams }: { searchParams: Promise<AdminSearchParams> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();

  const { data: drafts, error: draftsErr } = await supabase
    .from("applicants")
    .select("id, full_name, email, country, updated_at, email_verified_at")
    .eq("draft", true);

  // Hide drafts whose email already has a SUBMITTED application. These are
  // orphaned duplicates (the person started, abandoned, then restarted fresh
  // and completed under a new row, or re-applied after submitting) — they are
  // not genuinely in progress, so showing them here is misleading. Emails are
  // stored lowercased, so a lowercased Set is an exact anti-join.
  const { data: submittedRows, error: submittedErr } = await supabase
    .from("applicants")
    .select("email")
    .eq("draft", false);
  const submittedEmails = new Set(
    (submittedRows ?? [])
      .map((r) => (r.email ?? "").trim().toLowerCase())
      .filter(Boolean),
  );
  const liveDrafts = (drafts ?? []).filter(
    (d) => !submittedEmails.has((d.email ?? "").trim().toLowerCase()),
  );

  // Answers for these drafts (only when there ARE drafts — avoids an empty .in()).
  const ids = liveDrafts.map((d) => d.id);
  const { data: answers, error: answersErr } =
    ids.length > 0
      ? await supabase
          .from("candidate_answers")
          .select("applicant_id, step, updated_at")
          .in("applicant_id", ids)
      : { data: [] as { applicant_id: string; step: number; updated_at: string }[], error: null };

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

  // CV presence — read-only lookup of the uploads table (kind = 'cv'). Used only
  // for a small "CV uploaded" hint; this page never writes uploads.
  const { data: cvUploads, error: uploadsErr } =
    ids.length > 0
      ? await supabase
          .from("uploads")
          .select("applicant_id")
          .eq("kind", "cv")
          .in("applicant_id", ids)
      : { data: [] as { applicant_id: string | null }[], error: null };
  const cvByApplicant = new Set<string>();
  for (const u of cvUploads ?? []) {
    if (u.applicant_id) cvByApplicant.add(u.applicant_id);
  }

  // Most-recent follow-up per applicant — read from the EXISTING email_sends
  // table (no new table), filtered to this feature's template key. Reduced to a
  // map of entity_id → max(created_at). Read-only.
  let followUps: Array<{ entity_id: string | null; created_at: string }> = [];
  let followUpsFailed = false;
  if (ids.length > 0) {
    try {
      followUps = (await messagingRepository().listSendRecords({
        templateKey: "application-follow-up",
        entityIds: ids,
        limit: 20000,
      })).map((row) => ({ entity_id: row.entityId, created_at: row.createdAt }));
    } catch (error) {
      followUpsFailed = true;
      console.error("admin/in-progress follow-up log read failed", error);
    }
  }
  const lastFollowUpByApplicant = new Map<string, number>();
  for (const f of followUps) {
    if (!f.entity_id) continue;
    const t = f.created_at ? Date.parse(f.created_at) : 0;
    const prev = lastFollowUpByApplicant.get(f.entity_id) ?? 0;
    if (t > prev) lastFollowUpByApplicant.set(f.entity_id, t);
  }

  // Build the serializable DTO the client island renders. All relative-time
  // labels are pre-formatted server-side so the prop stays plain data; the most
  // recent activity drives the sort, then the field is dropped from the row.
  const rows: InProgressRow[] = liveDrafts
    .map((d) => {
      const a = agg.get(d.id);
      // Every draft has at least basics saved (step 1), so floor at 1.
      const furthestStep = a && a.furthest > 0 ? a.furthest : 1;
      const updatedMs = d.updated_at ? Date.parse(d.updated_at) : 0;
      const lastActiveMs = Math.max(updatedMs, a?.lastAnswer ?? 0);
      const followUpMs = lastFollowUpByApplicant.get(d.id) ?? 0;
      return {
        row: {
          id: d.id,
          name: (d.full_name ?? "").trim() || "Unnamed applicant",
          email: d.email,
          country: (d.country ?? "").trim() || null,
          furthestStep,
          totalSteps: TOTAL_STEPS,
          answersFilled: a?.count ?? 0,
          cvUploaded: cvByApplicant.has(d.id),
          emailVerified: d.email_verified_at != null,
          lastActiveLabel: timeAgo(lastActiveMs),
          lastFollowUpLabel: followUpMs ? timeAgo(followUpMs) : "—",
          lastFollowUpExact: formatExact(followUpMs),
        } satisfies InProgressRow,
        lastActiveMs,
      };
    })
    .sort((x, y) => y.lastActiveMs - x.lastActiveMs)
    .map((r) => r.row);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          In progress
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Follow up with applicants who started but have not submitted yet.
        </p>
      </header>

      {/* Auto-refresh so the board reflects edits as applicants type. */}
      <LiveRefresh />

      {draftsErr || submittedErr || answersErr || uploadsErr || followUpsFailed ? (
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
        <InProgressFollowUp rows={rows} initialQuery={(singleParam(sp.q) ?? "").trim().slice(0, 200)} initialCountry={(singleParam(sp.country) ?? "").slice(0, 100)} />
      )}
    </div>
  );
}
