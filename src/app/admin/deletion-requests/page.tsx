// Deletion requests — the GDPR erasure queue. Server Component.
//
// The privacy notice promises that deletion requests are actioned within
// 30 days. requestDeletion (src/app/portal/data/actions.ts) only soft-flags
// applicants.data_deletion_requested_at — this page is the admin surface that
// makes those flags visible so requests cannot silently age past the deadline.
//
// Reads use supabaseAdmin() (service role, bypasses RLS) because flagged rows
// must be visible regardless of row policies; the /admin layout already gates
// the tree, and we re-check authorizeAdmin() here since this read bypasses RLS.
//
// Deliberately NO delete button: hard-deletes are a human-reviewed manual act
// (contractual obligations must be checked first) — see the runbook block.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  STATUS_BADGE,
  STATUS_LABELS,
  type ApplicationStatus,
} from "@/lib/admin/status";

export const metadata: Metadata = { title: "Deletion requests" };

// Force-dynamic so the queue and deadline countdowns always reflect now().
export const dynamic = "force-dynamic";

// The privacy notice commitment: requests are actioned within 30 days.
const DEADLINE_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Days until the 30-day deadline; negative = overdue. Floor, so "Due today"
 *  means the deadline falls within the next 24h and overdue trips the moment
 *  the deadline passes — never a day late. A request made moments ago shows
 *  29, erring early rather than late on a statutory deadline. */
function daysRemaining(requestedAt: string, now: number): number {
  const deadline = new Date(requestedAt).getTime() + DEADLINE_DAYS * MS_PER_DAY;
  return Math.floor((deadline - now) / MS_PER_DAY);
}

function deadlineLabel(days: number): string {
  if (days < 0) return `Overdue by ${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"}`;
  if (days === 0) return "Due today";
  return `${days} ${days === 1 ? "day" : "days"} left`;
}

// Status pill — same calm-tint treatment as the application pipeline badges.
function StatusPill({ status }: { status: ApplicationStatus }) {
  const style = STATUS_BADGE[status];
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset"
      style={{
        backgroundColor: style.bg,
        color: style.fg,
        "--tw-ring-color": style.ring,
      } as React.CSSProperties}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

export default async function DeletionRequestsPage() {
  // Belt-and-braces: the /admin layout gates the tree, but this page reads via
  // the service role (no RLS backstop), so verify the admin session directly.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const admin = supabaseAdmin();

  // Oldest request first — the closest deadline sits at the top of the queue.
  const { data, error } = await admin
    .from("applicants")
    .select("id, full_name, email, status, data_deletion_requested_at")
    .not("data_deletion_requested_at", "is", null)
    .order("data_deletion_requested_at", { ascending: true });

  if (error) {
    // This page exists to keep eyes on a statutory deadline — a failed read
    // must never masquerade as an empty queue.
    console.error("admin/deletion-requests read error:", error);
    return (
      <div className="space-y-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
            Deletion requests
          </h1>
        </header>
        <div
          role="alert"
          className="rounded-[var(--radius-card)] border border-red-300 bg-red-50 p-6 text-sm text-red-800"
        >
          <strong>Couldn&apos;t load the deletion queue.</strong> The database
          read failed, so this page can&apos;t confirm whether requests are
          waiting. Reload to retry — if this persists, check the queue
          directly in Supabase before assuming it&apos;s empty.
        </div>
      </div>
    );
  }

  // Per-request server component (force-dynamic): "now" is the request time.
  // The purity rule guards client re-renders, which can't occur here.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const requests = (data ?? []).map((row) => ({
    ...row,
    // .not(... "is", null) guarantees non-null; narrow for the type system.
    requestedAt: row.data_deletion_requested_at as string,
  }));
  const overdueCount = requests.filter(
    (r) => daysRemaining(r.requestedAt, now) < 0,
  ).length;

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          Privacy &amp; GDPR
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Deletion requests
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {requests.length === 0
            ? "No open deletion requests."
            : `${requests.length} ${requests.length === 1 ? "request" : "requests"} awaiting manual deletion` +
              (overdueCount > 0
                ? ` — ${overdueCount} past the ${DEADLINE_DAYS}-day deadline.`
                : `. Our privacy notice promises action within ${DEADLINE_DAYS} days.`)}
        </p>
      </header>

      {/* Manual runbook — deletion stays a deliberate human act, never a button. */}
      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
          How to action a request
        </h2>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--brand-gray-admin)]">
          <li>
            Confirm the request in the audit log (action{" "}
            <code className="rounded bg-[var(--brand-cream-admin)] px-1 py-0.5 text-xs text-[var(--brand-ink-admin)]">
              gdpr.deletion_requested
            </code>
            ) and check for contractual obligations that require retention.
          </li>
          <li>
            In Supabase, hard-delete the applicant rows below plus their
            uploads, answers, scores, and interview records, then remove the
            auth user.
          </li>
          <li>
            Email the requester to confirm the deletion is complete, then
            verify the row has disappeared from this queue.
          </li>
        </ol>
        <p className="mt-3 text-sm text-[var(--brand-gray-admin)]">
          There is intentionally no delete button here. Questions about a
          request go to{" "}
          <a
            href="mailto:hello@accqui.com"
            className="font-medium text-[var(--brand-navy)] underline underline-offset-2 hover:text-[var(--brand-gold)]"
          >
            hello@accqui.com
          </a>
          .
        </p>
      </section>

      {/* Queue */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {requests.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            When an applicant requests deletion from their portal, the request
            appears here with its {DEADLINE_DAYS}-day countdown.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {requests.map((request) => {
              const days = daysRemaining(request.requestedAt, now);
              const overdue = days < 0;
              return (
                <li
                  key={request.id}
                  className="px-5 py-4 transition-colors hover:bg-[var(--brand-cream-admin)]/50 md:px-6 md:py-5"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium leading-snug text-[var(--brand-ink-admin)]">
                          {request.full_name}
                        </p>
                        <StatusPill status={request.status} />
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--brand-gray-admin)]">
                        <a
                          href={`mailto:${request.email}`}
                          className="max-w-[240px] truncate underline underline-offset-2 hover:text-[var(--brand-navy)]"
                        >
                          {request.email}
                        </a>
                        <span>
                          Requested{" "}
                          <time dateTime={request.requestedAt}>
                            {dateFmt.format(new Date(request.requestedAt))}
                          </time>
                        </span>
                      </div>
                    </div>

                    {/* Deadline countdown — red once the 30 days have lapsed. */}
                    <div className="sm:shrink-0 sm:pl-6 sm:text-right">
                      <p
                        className={[
                          "text-sm font-semibold tabular-nums",
                          overdue ? "text-red-600" : "text-[var(--brand-navy)]",
                        ].join(" ")}
                      >
                        {deadlineLabel(days)}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
                        {DEADLINE_DAYS}-day deadline
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
