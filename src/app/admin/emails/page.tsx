// Email health — failed and skipped sends made visible. Server Component.
//
// Every transactional email attempt is recorded in email_sends AFTER the
// provider attempt with its true outcome ('sent', 'failed', or one of the two
// skip statuses). A skipped send is the dangerous one: a paused template or a
// missing API key drops the email without anyone noticing. This page exists
// so those silent ghosts have a face — alongside outright failures, a quiet
// log of recent successes, and the state of the bulk-send outbox.
//
// Reads use the trusted messaging repository. The GCP implementation exposes
// only execute-only functions and no direct table grants; the /admin layout
// gates the tree and we re-check authorizeAdmin() here because this data is
// operationally sensitive.
//
// A failed read NEVER renders as an empty panel or a zero — each panel shows
// an explicit alert instead, because "no failures" must mean no failures.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { messagingRepository } from "@/lib/messaging";
import { EMAIL_TEMPLATES } from "@/lib/email/templates";

export const metadata: Metadata = { title: "Email health" };

// Always fresh — this page is the place you look when something seems wrong.
export const dynamic = "force-dynamic";

// How many rows each sends panel shows. The last 50 outcomes are plenty to
// spot a pattern; older history lives in the table itself.
const PANEL_LIMIT = 50;

// Safety cap on the outbox read. Active rows are bounded by in-flight batches
// (a 500-recipient batch is 500 rows), so 2000 covers real use — and if we
// ever hit the cap we say so rather than show silently partial counts.
const OUTBOX_ROW_CAP = 2000;

const numberFmt = new Intl.NumberFormat("en-GB");
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

// The two skip statuses, with plain-English reasons. Anything unexpected
// shows its raw status value so a new skip path can't hide.
const SKIP_REASON: Record<string, string> = {
  skipped_disabled: "Template paused",
  skipped_no_key: "No API key configured",
};

interface SendRow {
  id: string;
  created_at: string;
  template_key: string;
  to_email: string;
  status: string;
  error: string | null;
  entity_type: string | null;
  entity_id: string | null;
}

interface OutboxRow {
  batch_id: string;
  status: string;
  created_at: string;
}

async function panel<T>(operation: Promise<T>): Promise<{ data: T | null; error: unknown | null }> {
  try {
    return { data: await operation, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

/** Friendly template name where we know the key; the raw key otherwise. */
function templateName(key: string): string {
  if (key === "events-tickets") return "Archived purchase message";
  const t = (EMAIL_TEMPLATES as Record<string, { name: string } | undefined>)[
    key
  ];
  return t?.name ?? key;
}

/** Coarse human age from an ISO timestamp — minutes, then hours, then days. */
function ageLabel(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "under a minute";
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ${mins % 60} min`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

// Explicit per-panel failure state — replaces the table so a failed read can
// never masquerade as an empty (healthy-looking) panel.
function PanelError({ what }: { what: string }) {
  return (
    <div
      role="alert"
      className="border-t border-red-300 bg-red-50 px-5 py-5 text-sm text-red-800 md:px-6"
    >
      <strong>Couldn&apos;t load {what}.</strong> The database read failed, so
      this panel can&apos;t confirm what&apos;s there. Nothing is shown rather
      than a misleading empty list. Reload to retry; if this persists, check
      the table directly in Supabase before assuming it&apos;s healthy.
    </div>
  );
}

function PanelEmpty({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
      {children}
    </p>
  );
}

// Shared cell: where the send pointed. Applicant entities link straight to
// the application; anything else shows its type plainly.
function EntityCell({
  entityType,
  entityId,
}: {
  entityType: string | null;
  entityId: string | null;
}) {
  if (entityType === "applicant" && entityId) {
    return (
      <Link
        href={`/admin/applications/${entityId}`}
        className="font-medium text-[var(--brand-navy)] underline underline-offset-2 hover:text-[var(--brand-gold)]"
      >
        View application
      </Link>
    );
  }
  if (entityType === "events_order") return <span className="text-[var(--brand-gray-admin)]">Archived purchase</span>;
  if (entityType) {
    return <span className="text-[var(--brand-gray-admin)]">{entityType}</span>;
  }
  return <span className="text-[var(--brand-gray-admin)]">—</span>;
}

function TemplateCell({ templateKey }: { templateKey: string }) {
  const name = templateName(templateKey);
  return (
    <div className="min-w-0">
      <p className="text-[var(--brand-ink-admin)]">{name}</p>
      {templateKey !== "events-tickets" && name !== templateKey && (
        <p className="mt-0.5 font-mono text-[11px] text-[var(--brand-gray-admin)]">
          {templateKey}
        </p>
      )}
    </div>
  );
}

export default async function EmailHealthPage() {
  // Belt-and-braces: the /admin layout gates the tree, but this page reads via
  // the service role (no RLS backstop), so verify the admin session directly.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const messaging = messagingRepository();

  // Per-request server component (force-dynamic): "now" is the request time.
  // The purity rule guards client re-renders, which can't occur here.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  // Five independent reads, each with its own error handling — one failing
  // panel must not blank the other three.
  const [failedRes, skippedRes, recentRes, outboxRes, cancelledRes] =
    await Promise.all([
      panel(messaging.listSendRecords({ statuses: ["failed"], limit: PANEL_LIMIT })),
      panel(messaging.listSendRecords({ statuses: ["skipped_disabled", "skipped_no_key"], limit: PANEL_LIMIT })),
      panel(messaging.listSendRecords({ statuses: ["sent"], limit: PANEL_LIMIT })),
      panel(messaging.listActiveOutbox(OUTBOX_ROW_CAP)),
      panel(messaging.countOutbox("cancelled")),
    ]);

  if (failedRes.error)
    console.error("admin/emails failed-sends read error:", failedRes.error);
  if (skippedRes.error)
    console.error("admin/emails skipped-sends read error:", skippedRes.error);
  if (recentRes.error)
    console.error("admin/emails recent-sends read error:", recentRes.error);
  if (outboxRes.error)
    console.error("admin/emails outbox read error:", outboxRes.error);
  if (cancelledRes.error)
    console.error(
      "admin/emails outbox cancelled-count read error:",
      cancelledRes.error,
    );

  const mapSend = (rows: NonNullable<typeof failedRes.data>): SendRow[] => rows.map((row) => ({
    id: row.id,
    created_at: row.createdAt,
    template_key: row.templateKey,
    to_email: row.toEmail,
    status: row.status,
    error: row.error,
    entity_type: row.entityType,
    entity_id: row.entityId,
  }));
  const failed = failedRes.data ? mapSend(failedRes.data) : [];
  const skipped = skippedRes.data ? mapSend(skippedRes.data) : [];
  const recent = recentRes.data ? mapSend(recentRes.data) : [];

  // OUTBOX — group active rows by batch. Rows arrive oldest-first, so the
  // first row seen for a batch carries its oldest created_at (the batch age).
  const outboxRows: OutboxRow[] = (outboxRes.data ?? []).map((row) => ({
    batch_id: row.batchId,
    status: row.status,
    created_at: row.createdAt,
  }));
  const outboxCapped = !outboxRes.error && outboxRows.length === OUTBOX_ROW_CAP;
  const batchMap = new Map<
    string,
    { queued: number; sending: number; failed: number; oldest: string }
  >();
  for (const row of outboxRows) {
    let entry = batchMap.get(row.batch_id);
    if (!entry) {
      entry = { queued: 0, sending: 0, failed: 0, oldest: row.created_at };
      batchMap.set(row.batch_id, entry);
    }
    if (row.status === "queued") entry.queued += 1;
    else if (row.status === "sending") entry.sending += 1;
    else if (row.status === "failed") entry.failed += 1;
  }
  const batches = [...batchMap.entries()];
  const cancelledCount = cancelledRes.error ? null : (cancelledRes.data ?? 0);

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          System
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Email health
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Every email attempt and its true outcome: failures, silently skipped
          sends, recent successes, and the state of the bulk-send outbox.
        </p>
      </header>

      {/* FAILED — the provider tried and could not deliver. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="border-b border-[var(--border)] px-5 py-4 md:px-6">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            Failed sends
          </h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            The provider attempted these and they did not go out. Last{" "}
            {PANEL_LIMIT}, newest first.
          </p>
        </div>
        {failedRes.error ? (
          <PanelError what="the failed sends" />
        ) : failed.length === 0 ? (
          <PanelEmpty>No failures. Good.</PanelEmpty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                <th className="px-5 py-2.5 font-medium md:px-6">When</th>
                <th className="px-5 py-2.5 font-medium">Template</th>
                <th className="px-5 py-2.5 font-medium">Recipient</th>
                <th className="px-5 py-2.5 font-medium">Error</th>
                <th className="px-5 py-2.5 pr-5 font-medium md:pr-6">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {failed.map((row) => (
                <tr key={row.id} className="align-top text-[var(--brand-ink-admin)]">
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums md:px-6">
                    <time dateTime={row.created_at}>
                      {dateTimeFmt.format(new Date(row.created_at))}
                    </time>
                  </td>
                  <td className="px-5 py-2.5">
                    <TemplateCell templateKey={row.template_key} />
                  </td>
                  <td className="max-w-[220px] truncate px-5 py-2.5">
                    {row.to_email}
                  </td>
                  <td className="max-w-[280px] px-5 py-2.5 text-red-700">
                    {row.error?.trim() || "(no error message recorded)"}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 pr-5 md:pr-6">
                    <EntityCell
                      entityType={row.entity_type}
                      entityId={row.entity_id}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* SKIPPED — never even attempted. These are the silent ghosts: a paused
          template or a missing API key drops the email without an error. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="border-b border-[var(--border)] px-5 py-4 md:px-6">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            Skipped sends
          </h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            Never attempted: dropped by a paused template or a missing API
            key. The recipient received nothing. Last {PANEL_LIMIT}, newest
            first.
          </p>
        </div>
        {skippedRes.error ? (
          <PanelError what="the skipped sends" />
        ) : skipped.length === 0 ? (
          <PanelEmpty>
            No skipped sends. When a paused template or a missing API key
            swallows an email, it appears here.
          </PanelEmpty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                <th className="px-5 py-2.5 font-medium md:px-6">When</th>
                <th className="px-5 py-2.5 font-medium">Template</th>
                <th className="px-5 py-2.5 font-medium">Recipient</th>
                <th className="px-5 py-2.5 font-medium">Why skipped</th>
                <th className="px-5 py-2.5 pr-5 font-medium md:pr-6">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {skipped.map((row) => (
                <tr key={row.id} className="align-top text-[var(--brand-ink-admin)]">
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums md:px-6">
                    <time dateTime={row.created_at}>
                      {dateTimeFmt.format(new Date(row.created_at))}
                    </time>
                  </td>
                  <td className="px-5 py-2.5">
                    <TemplateCell templateKey={row.template_key} />
                  </td>
                  <td className="max-w-[220px] truncate px-5 py-2.5">
                    {row.to_email}
                  </td>
                  <td className="max-w-[280px] px-5 py-2.5">
                    <span className="font-medium">
                      {SKIP_REASON[row.status] ?? row.status}
                    </span>
                    {row.error?.trim() && (
                      <span className="text-[var(--brand-gray-admin)]">
                        {" "}
                        : {row.error}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 pr-5 md:pr-6">
                    <EntityCell
                      entityType={row.entity_type}
                      entityId={row.entity_id}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* RECENT — a quiet log of what actually went out. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="border-b border-[var(--border)] px-5 py-4 md:px-6">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            Recent sends
          </h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            Successfully handed to the provider. Last {PANEL_LIMIT}, newest
            first.
          </p>
        </div>
        {recentRes.error ? (
          <PanelError what="the recent sends" />
        ) : recent.length === 0 ? (
          <PanelEmpty>
            No sends recorded yet. Once an email goes out, it appears here.
          </PanelEmpty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                <th className="px-5 py-2.5 font-medium md:px-6">When</th>
                <th className="px-5 py-2.5 font-medium">Template</th>
                <th className="px-5 py-2.5 pr-5 font-medium md:pr-6">
                  Recipient
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {recent.map((row) => (
                <tr key={row.id} className="align-top text-[var(--brand-ink-admin)]">
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums md:px-6">
                    <time dateTime={row.created_at}>
                      {dateTimeFmt.format(new Date(row.created_at))}
                    </time>
                  </td>
                  <td className="px-5 py-2.5">
                    <TemplateCell templateKey={row.template_key} />
                  </td>
                  <td className="max-w-[260px] truncate px-5 py-2.5 pr-5 md:pr-6">
                    {row.to_email}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* OUTBOX — bulk sends waiting to go out, grouped by batch. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="border-b border-[var(--border)] px-5 py-4 md:px-6">
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
            Outbox
          </h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            Bulk-send batches with queued, sending, or failed rows. The
            dispatcher runs every five minutes; a batch that keeps ageing here
            is stuck.
          </p>
        </div>
        {outboxRes.error ? (
          <PanelError what="the outbox" />
        ) : batches.length === 0 ? (
          <PanelEmpty>
            No active batches. Nothing queued, sending, or failed.
          </PanelEmpty>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]">
                  <th className="px-5 py-2.5 font-medium md:px-6">Batch</th>
                  <th className="px-5 py-2.5 text-right font-medium">Queued</th>
                  <th className="px-5 py-2.5 text-right font-medium">
                    Sending
                  </th>
                  <th className="px-5 py-2.5 text-right font-medium">Failed</th>
                  <th className="px-5 py-2.5 pr-5 text-right font-medium md:pr-6">
                    Age
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {batches.map(([batchId, counts]) => (
                  <tr key={batchId} className="text-[var(--brand-ink-admin)]">
                    <td
                      className="px-5 py-2.5 font-mono text-xs md:px-6"
                      title={batchId}
                    >
                      {batchId.slice(0, 8)}
                    </td>
                    <td className="px-5 py-2.5 text-right tabular-nums">
                      {numberFmt.format(counts.queued)}
                    </td>
                    <td className="px-5 py-2.5 text-right tabular-nums">
                      {numberFmt.format(counts.sending)}
                    </td>
                    <td
                      className={[
                        "px-5 py-2.5 text-right tabular-nums",
                        counts.failed > 0 ? "font-semibold text-red-600" : "",
                      ].join(" ")}
                    >
                      {numberFmt.format(counts.failed)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-2.5 pr-5 text-right tabular-nums md:pr-6">
                      {ageLabel(counts.oldest, now)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {outboxCapped && (
              <p
                role="alert"
                className="border-t border-amber-300 bg-amber-50 px-5 py-3 text-xs text-amber-900 md:px-6"
              >
                The outbox read hit its {numberFmt.format(OUTBOX_ROW_CAP)}-row
                cap, so the counts above may be partial. Check email_outbox
                directly in Supabase for the full picture.
              </p>
            )}
          </>
        )}
        <div className="border-t border-[var(--border)] px-5 py-3 md:px-6">
          {cancelledRes.error ? (
            <p role="alert" className="text-xs text-red-700">
              Cancelled rows: — (the count read failed; reload to retry rather
              than assuming zero).
            </p>
          ) : (
            <p className="text-xs text-[var(--brand-gray-admin)]">
              Cancelled rows (all time):{" "}
              <span className="tabular-nums text-[var(--brand-ink-admin)]">
                {numberFmt.format(cancelledCount ?? 0)}
              </span>
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
