"use client";

// Admin control surface for the Restart London invite campaign.
//
// This is an ADMIN-SIDE, EMAIL-ONLY island. It renders one server-paginated
// page of recipients and exposes the campaign actions: import a CSV, send a
// single invite, dry run, send a test, and (behind a typed confirm) send to
// every eligible recipient. The visual layer is cloned from
// InProgressFollowUp.tsx (tokens, table markup, badge dots, button classes)
// but the DATA model is different on purpose:
//
//   - Search + pagination are SERVER-side. The parent page already called
//     listRecipients({ search, page, pageSize }) and handed us ONE page as
//     `rows` + `total` + `page`. The search box and Prev/Next mutate the URL
//     (?search / ?page) and let the server re-render. We never filter or
//     paginate in memory, and there is no multi-select bulk state here.
//
//   - Sends go straight through the server actions (sendOne / sendBulkEligible
//     / sendTest / dryRun). No client-side address handling beyond the test
//     field; eligibility is decided server-side.
//
// useTransition() drives the pending state. When Resend is not configured every
// SEND control is disabled (import + dry run are not sends, so they stay live).

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { RecipientRow } from "@/lib/restart-london/recipients";
import {
  sendOne,
  sendBulkEligible,
  sendTest,
  dryRun,
} from "@/app/admin/restart-london/actions";

// Mirrors the listRecipients() default pageSize (recipients.ts). The parent
// page paginates with this size, so Math.ceil(total / PAGE_SIZE) gives the
// correct page count for the Next/Prev guards.
const PAGE_SIZE = 50;

// The exact note shown (and the gate) when sending is not wired up.
const NO_RESEND_NOTE = "Set RESEND_API_KEY to enable sending.";

type Counts = {
  total: number;
  valid: number;
  invalid: number;
  suppressed: number;
  sent: number;
  pending: number;
  corrected: number;
};

type DryRunResult = {
  counts: Counts;
  sample: Array<{ firstName: string; emailMasked: string }>;
};

type Banner = { ok: boolean; text: string } | null;

/** Classify a row into a single status used for the badge + send gating. */
function rowStatus(
  row: RecipientRow,
): "sent" | "queued" | "suppressed" | "invalid" | "valid" {
  if (row.send_status === "sent") return "sent";
  if (row.suppressed) return "suppressed";
  if (!row.email_valid) return "invalid";
  if (row.send_status === "queued") return "queued";
  return "valid";
}

/** A row can only be sent if it is eligible AND Resend is configured. */
function canSend(row: RecipientRow): boolean {
  const status = rowStatus(row);
  return status === "valid";
}

export function RestartLondonCampaign({
  rows,
  total,
  counts,
  page,
  resendConfigured,
}: {
  rows: RecipientRow[];
  total: number;
  counts: Counts;
  page: number;
  resendConfigured: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [pending, startTransition] = useTransition();

  // Import state — separate from the action transition so a slow upload does
  // not freeze the send buttons (and vice versa).
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<Banner>(null);

  // Search box mirrors the URL on first render; the server owns the result set.
  const [searchInput, setSearchInput] = useState(
    () => searchParams.get("search") ?? "",
  );

  // Per-row + global send banners and the dry-run panel.
  const [actionMsg, setActionMsg] = useState<Banner>(null);
  const [sentIds, setSentIds] = useState<ReadonlySet<string>>(new Set());
  const [dryRunResult, setDryRunResult] = useState<DryRunResult | null>(null);

  // Test-send field.
  const [testEmail, setTestEmail] = useState("");

  // Send-to-all confirm gate — the button only arms when this reads SEND.
  const [confirmText, setConfirmText] = useState("");

  const currentPage = Math.max(1, page);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasPrev = currentPage > 1;
  const hasNext = currentPage < totalPages;

  // ── URL helpers (server-side search + pagination) ──────────────────────────
  function pushParams(mutate: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(searchParams.toString());
    mutate(params);
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  function onSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const value = searchInput.trim();
    pushParams((params) => {
      if (value) params.set("search", value);
      else params.delete("search");
      // A new search always returns to the first page.
      params.delete("page");
    });
  }

  function goToPage(next: number) {
    pushParams((params) => {
      if (next <= 1) params.delete("page");
      else params.set("page", String(next));
    });
  }

  // ── Import (multipart POST; NOT a send, so always available) ────────────────
  function doImport() {
    if (importing || !file) return;
    setImportMsg(null);
    setImporting(true);
    const formData = new FormData();
    formData.append("file", file);
    // Do not set Content-Type: the browser sets the multipart boundary itself.
    fetch("/api/admin/restart-london/import", {
      method: "POST",
      body: formData,
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as
          | { ok: true; summary: { parsed: number; deduped: number; corrected: number; invalid: number } }
          | { ok: false; error?: string }
          | null;
        if (data && data.ok) {
          const s = data.summary;
          setImportMsg({
            ok: true,
            text: `Imported. ${s.parsed} parsed, ${s.deduped} deduped, ${s.corrected} corrected, ${s.invalid} invalid.`,
          });
          setFile(null);
          // Pull the freshly imported rows into the table.
          router.refresh();
        } else {
          setImportMsg({
            ok: false,
            text:
              data && !data.ok && data.error
                ? `Import failed: ${data.error}`
                : "Import failed. Please check the file and try again.",
          });
        }
      })
      .catch((err: unknown) => {
        setImportMsg({
          ok: false,
          text:
            err instanceof Error
              ? `Import failed: ${err.message}`
              : "Import failed. Please try again.",
        });
      })
      .finally(() => setImporting(false));
  }

  // ── Per-row send ────────────────────────────────────────────────────────────
  function doSendOne(row: RecipientRow) {
    if (pending || sentIds.has(row.id) || !resendConfigured || !canSend(row)) {
      return;
    }
    setActionMsg(null);
    startTransition(async () => {
      try {
        const r = await sendOne(row.id);
        if (r.ok) {
          setSentIds((prev) => new Set(prev).add(row.id));
          setActionMsg({ ok: true, text: `Invite queued for ${row.email}.` });
        } else {
          setActionMsg({
            ok: false,
            text: r.error
              ? `Could not send: ${r.error}`
              : "Could not send the invite. Please try again.",
          });
        }
      } catch (err) {
        setActionMsg({
          ok: false,
          text:
            err instanceof Error
              ? `Could not send: ${err.message}`
              : "Could not send the invite. Please try again.",
        });
      }
    });
  }

  // ── Dry run (not a send) ────────────────────────────────────────────────────
  function doDryRun() {
    if (pending) return;
    setActionMsg(null);
    startTransition(async () => {
      try {
        const result = await dryRun();
        setDryRunResult(result);
      } catch (err) {
        setActionMsg({
          ok: false,
          text:
            err instanceof Error
              ? `Dry run failed: ${err.message}`
              : "Dry run failed. Please try again.",
        });
      }
    });
  }

  // ── Send test ───────────────────────────────────────────────────────────────
  function doSendTest() {
    const to = testEmail.trim().toLowerCase();
    if (pending || !resendConfigured || !to) return;
    setActionMsg(null);
    startTransition(async () => {
      try {
        const r = await sendTest(to);
        if (r.ok) {
          setActionMsg({ ok: true, text: `Test invite sent to ${to}.` });
          setTestEmail("");
        } else {
          setActionMsg({
            ok: false,
            text: r.error
              ? `Could not send test: ${r.error}`
              : "Could not send the test. Please try again.",
          });
        }
      } catch (err) {
        setActionMsg({
          ok: false,
          text:
            err instanceof Error
              ? `Could not send test: ${err.message}`
              : "Could not send the test. Please try again.",
        });
      }
    });
  }

  // ── Send to all eligible (typed SEND confirm gate) ──────────────────────────
  const confirmArmed = confirmText.trim().toUpperCase() === "SEND";
  function doSendBulk() {
    if (pending || !resendConfigured || !confirmArmed) return;
    setActionMsg(null);
    startTransition(async () => {
      try {
        const r = await sendBulkEligible();
        if (r.ok) {
          setActionMsg({
            ok: true,
            text:
              r.queued > 0
                ? `Queued ${r.queued} invite${r.queued === 1 ? "" : "s"}. They send over the next few minutes.`
                : "No eligible recipients to send to right now.",
          });
          setConfirmText("");
          router.refresh();
        } else {
          setActionMsg({
            ok: false,
            text: r.error
              ? `Bulk send failed: ${r.error}`
              : "Bulk send failed. Please try again.",
          });
        }
      } catch (err) {
        setActionMsg({
          ok: false,
          text:
            err instanceof Error
              ? `Bulk send failed: ${err.message}`
              : "Bulk send failed. Please try again.",
        });
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Resend gate note — only when sending is not wired up. */}
      {!resendConfigured && (
        <p
          role="note"
          className="rounded-[var(--radius-md)] border border-[var(--brand-gold)]/40 bg-[var(--brand-gold)]/[0.06] p-3 text-xs text-[var(--brand-ink-admin)]"
        >
          {NO_RESEND_NOTE}
        </p>
      )}

      {/* Counts strip — a quick read of the list health before any action. */}
      <div className="flex flex-wrap gap-2">
        <StatChip label="Total" value={counts.total} />
        <StatChip label="Valid" value={counts.valid} />
        <StatChip label="Invalid" value={counts.invalid} />
        <StatChip label="Suppressed" value={counts.suppressed} />
        <StatChip label="Sent" value={counts.sent} />
        <StatChip label="Pending" value={counts.pending} />
        <StatChip label="Corrected" value={counts.corrected} />
      </div>

      {/* Import control — file input + button. Not a send, so always enabled. */}
      <section className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div>
          <h3 className="text-sm font-semibold text-[var(--brand-navy)]">
            Import recipients
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[var(--brand-gray-admin)]">
            Upload the Restart London CSV. New rows are added, existing rows are
            updated, and invalid or suppressed addresses are flagged.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="restart-london-file" className="sr-only">
            CSV file
          </label>
          <input
            id="restart-london-file"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              setImportMsg(null);
              setFile(e.target.files?.[0] ?? null);
            }}
            className="block max-w-full text-sm text-[var(--brand-ink-admin)] file:mr-3 file:cursor-pointer file:rounded-[var(--radius-md)] file:border file:border-[var(--brand-navy)] file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--brand-navy)] hover:file:bg-[var(--brand-cream-admin)]"
          />
          <button
            type="button"
            onClick={doImport}
            disabled={importing || !file}
            className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {importing ? "Importing…" : "Import CSV"}
          </button>
        </div>
        {importMsg && (
          <p
            role="status"
            className={[
              "rounded-[var(--radius-md)] border p-3 text-sm",
              importMsg.ok
                ? "border-[var(--border)] bg-[var(--brand-cream-admin)]/50 text-[var(--brand-ink-admin)]"
                : "border-red-300 bg-red-50 text-red-800",
            ].join(" ")}
          >
            {importMsg.text}
          </p>
        )}
      </section>

      {/* Campaign actions — dry run, test, send-to-all. */}
      <section className="space-y-4 rounded-[var(--radius-md)] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={doDryRun}
            disabled={pending}
            className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {pending ? "Working…" : "Dry run"}
          </button>

          <div className="flex items-center gap-2">
            <label htmlFor="restart-london-test" className="sr-only">
              Test address
            </label>
            <input
              id="restart-london-test"
              type="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-56 rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)] focus:border-[var(--brand-navy)] focus:outline-none"
            />
            <button
              type="button"
              onClick={doSendTest}
              disabled={pending || !resendConfigured || !testEmail.trim()}
              title={resendConfigured ? undefined : NO_RESEND_NOTE}
              className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Send test
            </button>
          </div>
        </div>

        {/* Send-to-all — gated behind a typed SEND because of the volume. */}
        <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--brand-gold)]/40 bg-[var(--brand-gold)]/[0.06] p-3">
          <p className="text-xs leading-relaxed text-[var(--brand-ink-admin)]">
            Send the invite to every eligible recipient (valid, not suppressed,
            not already sent). Type SEND to confirm, then send.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="restart-london-confirm" className="sr-only">
              Type SEND to confirm
            </label>
            <input
              id="restart-london-confirm"
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Type SEND"
              autoComplete="off"
              className="w-40 rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm uppercase tracking-[0.1em] text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)] placeholder:normal-case placeholder:tracking-normal focus:border-[var(--brand-navy)] focus:outline-none"
            />
            <button
              type="button"
              onClick={doSendBulk}
              disabled={pending || !resendConfigured || !confirmArmed}
              title={resendConfigured ? undefined : NO_RESEND_NOTE}
              className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {pending ? "Queuing…" : "Send to all eligible"}
            </button>
          </div>
        </div>

        {/* Action result banner (per-row send, test, bulk, dry-run errors). */}
        {actionMsg && (
          <p
            role="status"
            className={[
              "rounded-[var(--radius-md)] border p-3 text-sm",
              actionMsg.ok
                ? "border-[var(--border)] bg-[var(--brand-cream-admin)]/50 text-[var(--brand-ink-admin)]"
                : "border-red-300 bg-red-50 text-red-800",
            ].join(" ")}
          >
            {actionMsg.text}
          </p>
        )}

        {/* Dry-run panel — counts + masked sample. */}
        {dryRunResult && (
          <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/40 p-4">
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-sm font-semibold text-[var(--brand-navy)]">
                Dry run
              </h4>
              <button
                type="button"
                onClick={() => setDryRunResult(null)}
                className="cursor-pointer text-xs font-medium text-[var(--brand-navy)] underline-offset-2 hover:underline"
              >
                Dismiss
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <StatChip label="Total" value={dryRunResult.counts.total} />
              <StatChip label="Valid" value={dryRunResult.counts.valid} />
              <StatChip label="Invalid" value={dryRunResult.counts.invalid} />
              <StatChip
                label="Suppressed"
                value={dryRunResult.counts.suppressed}
              />
              <StatChip label="Sent" value={dryRunResult.counts.sent} />
              <StatChip label="Pending" value={dryRunResult.counts.pending} />
              <StatChip
                label="Corrected"
                value={dryRunResult.counts.corrected}
              />
            </div>
            <div>
              <p className="mb-2 text-xs uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
                Sample (masked)
              </p>
              {dryRunResult.sample.length === 0 ? (
                <p className="text-sm text-[var(--brand-gray-admin)]">
                  No eligible recipients in the sample.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)] bg-white">
                  {dryRunResult.sample.map((s, i) => (
                    <li
                      key={`${s.emailMasked}-${i}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 truncate font-medium text-[var(--brand-ink-admin)]">
                        {s.firstName || "(no first name)"}
                      </span>
                      <span className="shrink-0 truncate text-xs tabular-nums text-[var(--brand-gray-admin)]">
                        {s.emailMasked}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Search bar — server-side; submitting mutates ?search and resets ?page. */}
      <form
        role="search"
        onSubmit={onSearchSubmit}
        className="flex flex-wrap items-center gap-3"
      >
        <div className="flex min-w-[200px] flex-1 items-center gap-2">
          <label htmlFor="restart-london-search" className="sr-only">
            Search by name or email
          </label>
          <input
            id="restart-london-search"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search name or email"
            className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)] focus:border-[var(--brand-navy)] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)]"
        >
          Search
        </button>
        <span className="text-xs tabular-nums text-[var(--brand-gray-admin)]">
          {total} total
        </span>
      </form>

      {/* Table — name, email, role, status badge, per-row send. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                <th scope="col" className="px-5 py-3 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Email
                </th>
                <th
                  scope="col"
                  className="hidden px-4 py-3 font-medium md:table-cell"
                >
                  Role
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Status
                </th>
                <th scope="col" className="px-5 py-3 text-right font-medium">
                  <span className="sr-only">Send invite</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-5 py-10 text-center text-sm text-[var(--brand-gray-admin)]"
                  >
                    No recipients yet. Import a CSV to get started.
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const status = rowStatus(row);
                const justSent = sentIds.has(row.id);
                const sendable = canSend(row) && resendConfigured && !justSent;
                const name =
                  row.full_name?.trim() ||
                  row.first_name?.trim() ||
                  "(no name)";
                return (
                  <tr
                    key={row.id}
                    className="group transition-colors hover:bg-[var(--brand-navy)]/[0.02]"
                  >
                    <td className="px-5 py-3.5">
                      <span className="font-medium text-[var(--brand-ink-admin)]">
                        {name}
                      </span>
                      {row.internship_role && (
                        <span className="block truncate text-xs text-[var(--brand-gray-admin)] md:hidden">
                          {row.internship_role}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-[var(--brand-gray-admin)]">
                      <span className="break-all">{row.email}</span>
                    </td>
                    <td className="hidden px-4 py-3.5 text-[var(--brand-gray-admin)] md:table-cell">
                      {row.internship_role ?? "No role"}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusBadge status={justSent ? "sent" : status} />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {justSent ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--brand-gray-admin)]">
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                          />
                          Sent
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => doSendOne(row)}
                          disabled={pending || !sendable}
                          title={
                            resendConfigured
                              ? sendable
                                ? undefined
                                : "Not eligible to send"
                              : NO_RESEND_NOTE
                          }
                          className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Send
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination — server-driven via ?page. */}
        <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3">
          <span className="text-xs tabular-nums text-[var(--brand-gray-admin)]">
            Page {currentPage} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => goToPage(currentPage - 1)}
              disabled={!hasPrev}
              className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] transition-colors hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Prev
            </button>
            <button
              type="button"
              onClick={() => goToPage(currentPage + 1)}
              disabled={!hasNext}
              className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] transition-colors hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

// ── Small presentational helpers ─────────────────────────────────────────────

function StatChip({ label, value }: { label: string; value: number }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-1.5 text-xs shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <span className="uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
        {label}
      </span>
      <span className="font-semibold tabular-nums text-[var(--brand-ink-admin)]">
        {value}
      </span>
    </span>
  );
}

function StatusBadge({
  status,
}: {
  status: "sent" | "queued" | "suppressed" | "invalid" | "valid";
}) {
  const map: Record<typeof status, { label: string; dot: string; text: string }> = {
    sent: {
      label: "Sent",
      dot: "bg-emerald-500",
      text: "text-[var(--brand-ink-admin)]",
    },
    queued: {
      label: "Queued",
      dot: "bg-[var(--brand-gold)]",
      text: "text-[var(--brand-ink-admin)]",
    },
    suppressed: {
      label: "Suppressed",
      dot: "bg-[var(--brand-gray-admin)]/50",
      text: "text-[var(--brand-gray-admin)]",
    },
    invalid: {
      label: "Invalid",
      dot: "bg-red-400",
      text: "text-red-700",
    },
    valid: {
      label: "Valid",
      dot: "bg-[var(--brand-navy)]/60",
      text: "text-[var(--brand-ink-admin)]",
    },
  };
  const m = map[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs ${m.text}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
      {m.label}
    </span>
  );
}
