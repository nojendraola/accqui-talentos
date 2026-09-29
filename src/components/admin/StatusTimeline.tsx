// Status timeline — async Server Component (no client JS).
//
// Exposes the history that already exists for one applicant: status changes,
// note saves and other audit entries (audit_logs, entity_type='applicant')
// interleaved chronologically with contact history (email_sends), so the
// founder sees what happened and what was sent side by side.
//
// Reads use supabaseAdmin() (service role, BYPASSES RLS). That is safe here
// because the PARENT page is already admin-gated: the /admin layout gates the
// tree and the candidate profile page re-checks the admin session before this
// component is ever rendered. This component must only be mounted from those
// admin-gated server pages.
//
// Honesty rules:
// - A failed audit_logs read is shown as an explicit error, never as an empty
//   timeline ("nothing happened" must mean nothing happened).
// - email_sends is created by migration 0017, which may not be applied yet —
//   a failed read there renders an inline "Email history unavailable" note
//   and MUST NOT hide the audit timeline.
import { supabaseAdmin } from "@/lib/supabase/admin";
import { messagingRepository } from "@/lib/messaging";
import { STATUS_LABELS, isApplicationStatus } from "@/lib/admin/status";
import type { Json } from "@/lib/supabase/types";

// How many rows we pull from each source, and how many entries are visible
// before the remainder collapses into a native <details> element.
const AUDIT_LIMIT = 50;
const EMAIL_LIMIT = 50;
const VISIBLE_ENTRIES = 10;

const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

// ── Entry model ─────────────────────────────────────────────────────────────

type TimelineEntry =
  | {
      kind: "status";
      id: string;
      createdAt: string;
      who: string;
      from: string | null; // human label (or raw key when unknown)
      to: string | null;
      bulk: boolean;
      aiReview: boolean;
    }
  | {
      kind: "quiet";
      id: string;
      createdAt: string;
      who: string;
      text: string;
    }
  | {
      kind: "email";
      id: string;
      createdAt: string;
      templateKey: string;
      outcome: "sent" | "failed" | "skipped";
      detail: string | null; // skip reason or failure error, shown quietly
    };

// Audit actions rendered as status changes. 'applicant.ai_reviewed' is the
// AI-review status flip (new → ai_reviewed); older rows may not carry
// before/after, in which case we render the event without inventing an arrow.
const STATUS_ACTIONS = new Set([
  "applicant.status.update",
  "applicant.status.bulk",
  "applicant.ai_reviewed",
]);

// Quiet one-liner labels for known applicant actions; anything unknown falls
// back to a humanised action key so new actions appear without code changes.
const QUIET_LABELS: Record<string, string> = {
  "applicant.note": "Note saved",
  "applicant.submitted": "Application submitted",
  "gdpr.export": "Data exported (GDPR)",
  "gdpr.deletion_requested": "Deletion requested (GDPR)",
};

function humaniseAction(action: string): string {
  const text = action.replace(/[._]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Pull a string `status` field out of an audit before/after Json blob.
function statusFromJson(value: Json | null): string | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const status = (value as Record<string, Json | undefined>).status;
    if (typeof status === "string") return status;
  }
  return null;
}

// Human label via STATUS_LABELS when the key exists, the raw key otherwise.
function statusLabel(key: string | null): string | null {
  if (key === null) return null;
  return isApplicationStatus(key) ? STATUS_LABELS[key] : key;
}

// email_sends.status → the three outcomes the founder cares about, plus a
// quiet detail for the skip variants so "skipped" is never a mystery.
function emailOutcome(status: string): {
  outcome: "sent" | "failed" | "skipped";
  detail: string | null;
} {
  switch (status) {
    case "sent":
      return { outcome: "sent", detail: null };
    case "failed":
      return { outcome: "failed", detail: null };
    case "skipped_disabled":
      return { outcome: "skipped", detail: "template disabled" };
    case "skipped_no_key":
      return { outcome: "skipped", detail: "no API key" };
    default:
      // Unknown future status — show it raw rather than guessing.
      return { outcome: "skipped", detail: status };
  }
}

// ── Row rendering ───────────────────────────────────────────────────────────

function EntryRow({ entry }: { entry: TimelineEntry }) {
  return (
    <li className="px-5 py-3 md:px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <div className="min-w-0 flex-1">
          {entry.kind === "status" && (
            <p className="text-sm leading-snug text-[var(--brand-ink-admin)]">
              {entry.from !== null || entry.to !== null ? (
                <>
                  <span className="font-medium">{entry.from ?? "—"}</span>
                  <span
                    aria-hidden="true"
                    className="px-1.5 text-[var(--brand-gray-admin)]"
                  >
                    →
                  </span>
                  <span className="sr-only"> changed to </span>
                  <span className="font-medium">{entry.to ?? "—"}</span>
                </>
              ) : (
                <span className="font-medium">AI review completed</span>
              )}
              <span className="text-[var(--brand-gray-admin)]">
                {", "}
                {entry.who}
                {entry.aiReview && entry.from !== null
                  ? " (AI review)"
                  : ""}
                {entry.bulk ? " (bulk update)" : ""}
              </span>
            </p>
          )}
          {entry.kind === "quiet" && (
            <p className="text-sm leading-snug text-[var(--brand-gray-admin)]">
              {entry.text}, {entry.who}
            </p>
          )}
          {entry.kind === "email" && (
            <p className="text-sm leading-snug text-[var(--brand-gray-admin)]">
              Email:{" "}
              <code className="rounded bg-[var(--brand-cream-admin)] px-1 py-0.5 text-xs text-[var(--brand-ink-admin)]">
                {entry.templateKey}
              </code>{", "}
              <span
                className={
                  entry.outcome === "failed"
                    ? "font-medium text-[#8A2C2C]"
                    : entry.outcome === "sent"
                      ? "font-medium text-[#1E6B40]"
                      : "font-medium"
                }
              >
                {entry.outcome}
              </span>
              {entry.detail ? ` (${entry.detail})` : ""}
            </p>
          )}
        </div>
        <time
          dateTime={entry.createdAt}
          className="shrink-0 text-xs tabular-nums text-[var(--brand-gray-admin)]"
        >
          {dateTimeFmt.format(new Date(entry.createdAt))}
        </time>
      </div>
    </li>
  );
}

// ── Component ───────────────────────────────────────────────────────────────

export async function StatusTimeline({ applicantId }: { applicantId: string }) {
  const admin = supabaseAdmin();

  // Both reads in parallel; each failure is handled independently below.
  const [auditRes, emailResult] = await Promise.all([
    admin
      .from("audit_logs")
      .select("id, action, actor_email, before, after, created_at")
      .eq("entity_type", "applicant")
      .eq("entity_id", applicantId)
      .order("created_at", { ascending: false })
      .limit(AUDIT_LIMIT),
    messagingRepository().listSendRecords({
      entityType: "applicant",
      entityIds: [applicantId],
      limit: EMAIL_LIMIT,
    }).then((data) => ({ data, error: null })).catch((error) => ({ data: null, error })),
  ]);

  const entries: TimelineEntry[] = [];

  if (!auditRes.error) {
    for (const row of auditRes.data ?? []) {
      const who = row.actor_email ?? "system";
      if (STATUS_ACTIONS.has(row.action)) {
        const from = statusFromJson(row.before);
        const to = statusFromJson(row.after);
        entries.push({
          kind: "status",
          id: `audit-${row.id}`,
          createdAt: row.created_at,
          who,
          from: statusLabel(from),
          to: statusLabel(to),
          bulk: row.action === "applicant.status.bulk",
          aiReview: row.action === "applicant.ai_reviewed",
        });
      } else {
        entries.push({
          kind: "quiet",
          id: `audit-${row.id}`,
          createdAt: row.created_at,
          who,
          text: QUIET_LABELS[row.action] ?? humaniseAction(row.action),
        });
      }
    }
  } else {
    console.error("StatusTimeline audit_logs read error:", auditRes.error);
  }

  if (!emailResult.error) {
    for (const row of emailResult.data ?? []) {
      const { outcome, detail } = emailOutcome(row.status);
      entries.push({
        kind: "email",
        id: `email-${row.id}`,
        createdAt: row.createdAt,
        templateKey: row.templateKey,
        outcome,
        // A failure with a recorded error shows the reason; trim long
        // provider messages so one bad row can't swamp the timeline.
        detail:
          outcome === "failed" && row.error
            ? row.error.slice(0, 140)
            : detail,
      });
    }
  } else {
    // Expected until migration 0017 is applied — note it honestly below and
    // carry on: the audit timeline must still render.
    console.error("StatusTimeline email_sends read error:", emailResult.error);
  }

  // Interleave newest-first. Both sources are already sorted; a single sort
  // over the merged list keeps the interleaving correct.
  entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const visible = entries.slice(0, VISIBLE_ENTRIES);
  const earlier = entries.slice(VISIBLE_ENTRIES);

  return (
    <section
      aria-label="Application history"
      className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
    >
      <header className="border-b border-[var(--border)] px-5 py-4 md:px-6">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          History
        </h2>
        <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
          Status changes, notes and emails for this application, newest first.
        </p>
      </header>

      {/* A failed audit read is an error, never an empty timeline. */}
      {auditRes.error && (
        <div
          role="alert"
          className="mx-5 mt-4 rounded-lg border border-[#EFC9C9] bg-[#FBEDED] px-4 py-3 text-sm text-[#8A2C2C] md:mx-6"
        >
          <strong>Couldn&apos;t load the audit history.</strong> The database
          read failed, so this timeline can&apos;t confirm what has happened to
          this application. Reload to retry. Don&apos;t assume no decisions
          were made.
        </div>
      )}

      {/* email_sends arrives with migration 0017 — until then, say so plainly
          rather than implying no emails were sent. */}
      {emailResult.error && (
        <p className="mx-5 mt-4 rounded-lg border border-[var(--border)] bg-[var(--brand-cream-admin)] px-4 py-3 text-sm text-[var(--brand-gray-admin)] md:mx-6">
          Email history unavailable. Sent emails can&apos;t be shown right
          now, but the decisions below are unaffected.
        </p>
      )}

      {entries.length === 0 ? (
        !auditRes.error && (
          <p className="px-5 py-8 text-center text-sm text-[var(--brand-gray-admin)] md:px-6">
            No history yet. This application hasn&apos;t been touched.
          </p>
        )
      ) : (
        <>
          <ul className="divide-y divide-[var(--border)] py-1">
            {visible.map((entry) => (
              <EntryRow key={entry.id} entry={entry} />
            ))}
          </ul>

          {earlier.length > 0 && (
            <details className="border-t border-[var(--border)]">
              <summary className="cursor-pointer px-5 py-3 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)]/50 md:px-6">
                Show {earlier.length} earlier{" "}
                {earlier.length === 1 ? "entry" : "entries"}
              </summary>
              <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)] py-1">
                {earlier.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
