"use client";

// Admin follow-up controls for the "In progress" board (applicants who started
// but have NOT submitted). This is an ADMIN-SIDE, EMAIL-ONLY island: it renders
// the in-progress table with per-row + bulk "send follow-up" actions and calls
// the server actions in src/app/admin/applications/in-progress/actions.ts.
//
// It imports NOTHING from the candidate-facing apply flow and performs no draft
// writes itself — sending a reminder email cannot block, mutate, or corrupt a
// draft. Selection state is local and resets on navigation/refresh, so a stale
// selection can never feed a send after the rows underneath have changed.
//
// Double-send guards (belt and braces):
//   • the `pending` transition flag disables every send button while in flight;
//   • a session-local `sentIds` Set marks ids already sent in THIS session, so a
//     second click is a no-op even after the transition settles;
//   • a row that already has a recorded follow-up (lastFollowUpLabel ≠ "—")
//     requires an extra "send again" confirm step before it can be re-sent.

import Link from "next/link";
import { inProgressSearch } from "@/lib/admin/applications-query";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  sendFollowUpEmail,
  sendBulkFollowUpEmails,
  type FollowUpResult,
} from "@/app/admin/applications/in-progress/actions";

export type InProgressRow = {
  id: string;
  name: string;
  email: string;
  /** Country from the applicant's basics, or null if they haven't reached the
   *  location step yet. Drives the country filter and the muted name sub-line. */
  country: string | null;
  furthestStep: number;
  totalSteps: number;
  answersFilled: number;
  cvUploaded: boolean;
  emailVerified: boolean;
  lastActiveLabel: string;
  /** Relative "last follow-up sent" label, or "—" when none recorded.
   *  Used for the re-send guard + shown as the hover tooltip. */
  lastFollowUpLabel: string;
  /** Exact "last follow-up sent" timestamp (e.g. "15 Jun 2026, 23:18"), or "—". */
  lastFollowUpExact: string;
};

// The exact resume link every reminder points at (mirrors the email contract).
const RESUME_URL = "https://accqui.com/portal";
const PREVIEW_SUBJECT = "Your Accqui application is saved";

// Body copy shown in the preview — kept in sync with the follow-up email so an
// admin sees what the applicant will receive before committing to a send.
function previewBody(firstName: string): string[] {
  const hello = firstName ? `Hi ${firstName},` : "Hi,";
  return [
    hello,
    "Your Accqui application is saved and waiting. You started it but haven't submitted yet.",
    "When you're ready, pick up exactly where you left off using your secure link below. Nothing you've entered has been lost.",
    "Continue your application: " + RESUME_URL,
  ];
}

function firstNameOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "Unnamed applicant") return "";
  return trimmed.split(/\s+/)[0] ?? "";
}

export function InProgressFollowUp({ rows, initialQuery = "", initialCountry = "" }: {
  rows: InProgressRow[];
  initialQuery?: string;
  initialCountry?: string;
}) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  // Ids successfully sent within THIS browser session — independent of the
  // database label so a just-sent row is guarded even before the board refetches.
  const [sentIds, setSentIds] = useState<ReadonlySet<string>>(new Set());

  // Modal state: a single-row preview, or the bulk confirmation.
  const [previewRow, setPreviewRow] = useState<InProgressRow | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);

  // Inline result banners.
  const [singleMsg, setSingleMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [bulkResults, setBulkResults] = useState<FollowUpResult[] | null>(null);

  const [pending, startTransition] = useTransition();
  const headerCheckbox = useRef<HTMLInputElement>(null);

  // ── Filters (client-side; the whole in-progress set is already in memory, so
  // filtering here is instant and needs no refetch). ─────────────────────────
  const [countryFilter, setCountryFilter] = useState(initialCountry);
  const [query, setQuery] = useState(initialQuery);
  const detailSuffix = `?${inProgressSearch(query, countryFilter)}`;

  // Distinct countries present in the data, alphabetised, for the dropdown.
  const countries = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) if (r.country) set.add(r.country);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  // Rows after the country + text filters. Everything below (table, selection,
  // select-all, bulk send) operates on THIS list, so an action can only ever
  // target what is currently visible.
  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (countryFilter && r.country !== countryFilter) return false;
      if (q && !`${r.name} ${r.email}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, countryFilter, query]);

  // Only ids still present in the VISIBLE (filtered) rows count as selected — if
  // the rows change underneath (a refresh or a filter change), stale ids fall
  // away instead of being silently included in a bulk send.
  const selectedRows = useMemo(
    () => filteredRows.filter((r) => selectedIds.has(r.id)),
    [filteredRows, selectedIds],
  );
  const allSelected =
    filteredRows.length > 0 && selectedRows.length === filteredRows.length;
  const someSelected = selectedRows.length > 0 && !allSelected;
  const selectedCount = selectedRows.length;

  // `indeterminate` is a DOM property, not an attribute — set it imperatively.
  useEffect(() => {
    if (headerCheckbox.current) {
      headerCheckbox.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  // Lookup of the recipient names for the bulk result banner.
  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.id, r.name);
    return m;
  }, [rows]);

  function toggleRow(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds(
      allSelected ? new Set() : new Set(filteredRows.map((r) => r.id)),
    );
  }

  // ── Single send ──────────────────────────────────────────────────────────
  function doSendSingle(row: InProgressRow) {
    // Guard: never double-send within a session, never while a send is pending.
    if (pending || sentIds.has(row.id)) return;
    setSingleMsg(null);
    startTransition(async () => {
      try {
        const r = await sendFollowUpEmail(row.id);
        if (r.ok) {
          setSentIds((prev) => new Set(prev).add(row.id));
          setSingleMsg({ ok: true, text: "Follow-up email sent." });
          setPreviewRow(null);
        } else {
          setSingleMsg({
            ok: false,
            text: r.error
              ? `Couldn't send the follow-up: ${r.error}`
              : "Couldn't send the follow-up. Please try again.",
          });
        }
      } catch (e) {
        setSingleMsg({
          ok: false,
          text:
            e instanceof Error
              ? `Couldn't send the follow-up: ${e.message}`
              : "Couldn't send the follow-up. Please try again.",
        });
      }
    });
  }

  // ── Bulk send ────────────────────────────────────────────────────────────
  function doSendBulk() {
    if (pending || selectedCount === 0) return;
    // Skip ids already sent this session; the rest go out individually server-side.
    const ids = selectedRows
      .map((r) => r.id)
      .filter((id) => !sentIds.has(id));
    if (ids.length === 0) {
      setBulkOpen(false);
      setSingleMsg({
        ok: true,
        text: "Every selected applicant was already emailed this session.",
      });
      return;
    }
    setBulkResults(null);
    startTransition(async () => {
      try {
        const results = await sendBulkFollowUpEmails(ids);
        setSentIds((prev) => {
          const next = new Set(prev);
          for (const r of results) if (r.ok) next.add(r.applicantId);
          return next;
        });
        setBulkResults(results);
        setBulkOpen(false);
      } catch (e) {
        setBulkResults(
          ids.map((id) => ({
            applicantId: id,
            ok: false,
            error:
              e instanceof Error
                ? e.message
                : "The bulk send failed before anything was sent.",
          })),
        );
        setBulkOpen(false);
      }
    });
  }

  const bulkSucceeded = bulkResults?.filter((r) => r.ok) ?? [];
  const bulkFailed = bulkResults?.filter((r) => !r.ok) ?? [];

  return (
    <div className="space-y-4">
      {/* Guidance — follow-ups are a privilege, not a broadcast tool. */}
      <p className="text-xs leading-relaxed text-[var(--brand-gray-admin)]">
        Use follow-ups carefully. Applicants should only receive useful
        reminders about applications they started.
      </p>

      {/* Filter bar — country (the must-have) + a name/email search. Filters
          run client-side over the already-loaded set, so they apply instantly.
          Selecting "all" or clearing the search restores the full list. */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <label
            htmlFor="inprogress-country"
            className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]"
          >
            Country
          </label>
          <select
            id="inprogress-country"
            value={countryFilter}
            onChange={(e) => setCountryFilter(e.target.value)}
            className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] focus:border-[var(--brand-navy)] focus:outline-none"
          >
            <option value="">All countries</option>
            {countries.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div
          role="search"
          className="flex min-w-[200px] flex-1 items-center gap-2"
        >
          <label htmlFor="inprogress-search" className="sr-only">
            Search by name or email
          </label>
          <input
            id="inprogress-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or email"
            className="w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--brand-ink-admin)] placeholder:text-[var(--brand-gray-admin)] focus:border-[var(--brand-navy)] focus:outline-none"
          />
        </div>
        <span className="text-xs tabular-nums text-[var(--brand-gray-admin)]">
          {filteredRows.length} of {rows.length}
        </span>
      </div>

      {/* Bulk bar — always visible so the count is legible; action disabled at 0. */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <span className="text-sm font-medium text-[var(--brand-ink-admin)]">
          {selectedCount} selected
        </span>
        <button
          type="button"
          onClick={() => setBulkOpen(true)}
          disabled={selectedCount === 0 || pending}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Follow up with selected
        </button>
      </div>

      {/* Single-send result banner. */}
      {singleMsg && (
        <p
          role="status"
          className={[
            "rounded-[var(--radius-md)] border p-3 text-sm",
            singleMsg.ok
              ? "border-[var(--border)] bg-[var(--brand-cream-admin)]/50 text-[var(--brand-ink-admin)]"
              : "border-red-300 bg-red-50 text-red-800",
          ].join(" ")}
        >
          {singleMsg.text}
        </p>
      )}

      {/* Per-recipient bulk result banner. */}
      {bulkResults && (
        <section
          aria-label="Follow-up send results"
          className="space-y-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-white p-4 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
        >
          <p
            role="status"
            className={[
              "text-sm font-medium",
              bulkSucceeded.length > 0
                ? "text-[var(--brand-ink-admin)]"
                : "text-red-800",
            ].join(" ")}
          >
            {bulkFailed.length === 0
              ? "Follow-up emails queued. They'll send over the next few minutes."
              : `${bulkSucceeded.length} queued, ${bulkFailed.length} skipped. Queued emails send over the next few minutes.`}
          </p>
          <ul className="divide-y divide-[var(--border)] rounded-[var(--radius-md)] border border-[var(--border)]">
            {bulkResults.map((r) => (
              <li
                key={r.applicantId}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
              >
                <span className="min-w-0 truncate font-medium text-[var(--brand-ink-admin)]">
                  {nameById.get(r.applicantId) ?? r.applicantId}
                </span>
                {r.ok ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[var(--brand-gray-admin)]">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                    />
                    Queued
                  </span>
                ) : (
                  <span className="max-w-[60%] shrink-0 truncate text-xs text-[var(--brand-gray-admin)]">
                    Skipped{r.error ? `: ${r.error}` : ""}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              setBulkResults(null);
              setSelectedIds(new Set());
            }}
            className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40"
          >
            Dismiss
          </button>
        </section>
      )}

      {/* Table — same columns as the static board, plus checkbox, last
          follow-up, and an actions column. */}
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                <th scope="col" className="w-12 py-3 pl-5 pr-1">
                  <input
                    ref={headerCheckbox}
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="Select all in-progress applicants"
                    className="h-4 w-4 cursor-pointer accent-[var(--brand-navy)]"
                  />
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Applicant
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Progress
                </th>
                <th
                  scope="col"
                  className="hidden px-4 py-3 text-right font-medium sm:table-cell"
                >
                  Answers
                </th>
                <th
                  scope="col"
                  className="hidden px-4 py-3 font-medium md:table-cell"
                >
                  Email
                </th>
                <th
                  scope="col"
                  className="hidden px-4 py-3 text-right font-medium lg:table-cell"
                >
                  Last active
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Last follow-up
                </th>
                <th scope="col" className="px-5 py-3 text-right font-medium">
                  <span className="sr-only">Send follow-up</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {filteredRows.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-5 py-10 text-center text-sm text-[var(--brand-gray-admin)]"
                  >
                    No in-progress applications match these filters.
                  </td>
                </tr>
              )}
              {filteredRows.map((row) => {
                const isSelected = selectedIds.has(row.id);
                const alreadySentSession = sentIds.has(row.id);
                const previouslySent = row.lastFollowUpLabel !== "—";
                return (
                  <tr
                    key={row.id}
                    className={[
                      "group transition-colors hover:bg-[var(--brand-navy)]/[0.02]",
                      isSelected ? "bg-[var(--brand-gold)]/5" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <td className="py-3.5 pl-5 pr-1">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleRow(row.id)}
                        aria-label={`Select ${row.name}`}
                        className="h-4 w-4 cursor-pointer accent-[var(--brand-navy)]"
                      />
                    </td>
                    <td className="px-3 py-3.5">
                      <Link
                        href={`/admin/applications/${row.id}${detailSuffix}`}
                        className="block"
                        title="View saved answers + where they left off"
                      >
                        <span className="font-medium text-[var(--brand-ink-admin)] group-hover:text-[var(--brand-navy)] group-hover:underline">
                          {row.name}
                        </span>
                        <span className="block truncate text-xs text-[var(--brand-gray-admin)]">
                          {row.country ?? "Country not set"}
                        </span>
                        <span className="block truncate text-xs text-[var(--brand-gray-admin)] md:hidden">
                          {row.email}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-[var(--brand-ink-admin)]">
                      <span className="font-medium tabular-nums">
                        Step {row.furthestStep} of {row.totalSteps}
                      </span>
                      {row.cvUploaded && (
                        <span className="block text-xs text-[var(--brand-gray-admin)]">
                          CV uploaded
                        </span>
                      )}
                    </td>
                    <td className="hidden px-4 py-3.5 text-right tabular-nums text-[var(--brand-gray-admin)] sm:table-cell">
                      {row.answersFilled}
                    </td>
                    <td className="hidden px-4 py-3.5 text-[var(--brand-gray-admin)] md:table-cell">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={[
                            "h-1.5 w-1.5 rounded-full",
                            row.emailVerified
                              ? "bg-emerald-500"
                              : "bg-[var(--brand-gray-admin)]/40",
                          ].join(" ")}
                        />
                        {row.emailVerified ? "Verified" : "Unverified"}
                      </span>
                    </td>
                    <td className="hidden px-4 py-3.5 text-right text-[var(--brand-gray-admin)] lg:table-cell">
                      {row.lastActiveLabel}
                    </td>
                    <td className="px-4 py-3.5 text-right text-[var(--brand-gray-admin)]">
                      {alreadySentSession ? (
                        <span className="text-[var(--brand-ink-admin)]">
                          Just sent
                        </span>
                      ) : row.lastFollowUpExact !== "—" ? (
                        <span className="tabular-nums" title={row.lastFollowUpLabel}>
                          {row.lastFollowUpExact}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-3">
                        <Link
                          href={`/admin/applications/${row.id}${detailSuffix}`}
                          className="text-xs font-medium text-[var(--brand-navy)] underline-offset-2 hover:underline"
                          title="See their saved answers + where they left off"
                        >
                          View
                        </Link>
                        {alreadySentSession ? (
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
                            onClick={() => {
                              setSingleMsg(null);
                              setPreviewRow(row);
                            }}
                            disabled={pending}
                            className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--brand-navy)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] transition-colors hover:bg-[var(--brand-cream-admin)] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {previouslySent ? "Send again" : "Send follow-up"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── PREVIEW modal (per row) ─────────────────────────────────────────── */}
      {previewRow && (
        <PreviewModal
          row={previewRow}
          pending={pending}
          onClose={() => !pending && setPreviewRow(null)}
          onSend={() => doSendSingle(previewRow)}
        />
      )}

      {/* ── CONFIRM modal (bulk) ────────────────────────────────────────────── */}
      {bulkOpen && (
        <BulkConfirmModal
          recipients={selectedRows}
          pending={pending}
          onClose={() => !pending && setBulkOpen(false)}
          onConfirm={doSendBulk}
        />
      )}
    </div>
  );
}

// ── Accessible overlay primitive (no new dependency) ─────────────────────────
function ModalShell({
  labelledBy,
  onClose,
  children,
}: {
  labelledBy: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // Close on Escape — standard dialog affordance.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      {/* Backdrop — click to dismiss. */}
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-[var(--brand-navy)]/40"
      />
      <div className="relative z-10 w-full max-w-md rounded-[var(--radius-card)] border border-[var(--border)] bg-white p-6 shadow-[0_8px_32px_rgba(12,35,72,0.18)]">
        {children}
      </div>
    </div>
  );
}

function PreviewModal({
  row,
  pending,
  onClose,
  onSend,
}: {
  row: InProgressRow;
  pending: boolean;
  onClose: () => void;
  onSend: () => void;
}) {
  const previouslySent = row.lastFollowUpLabel !== "—";
  const body = previewBody(firstNameOf(row.name));

  return (
    <ModalShell labelledBy="follow-up-preview-title" onClose={onClose}>
      <h2
        id="follow-up-preview-title"
        className="text-base font-semibold text-[var(--brand-navy)]"
      >
        Send follow-up
      </h2>

      <div className="mt-4 space-y-3 text-sm">
        <div>
          <span className="block text-xs uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
            To
          </span>
          <span className="font-medium text-[var(--brand-ink-admin)]">
            {row.name}
          </span>
          <span className="block text-xs text-[var(--brand-gray-admin)]">
            {row.email}
          </span>
        </div>

        <div>
          <span className="block text-xs uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
            Subject
          </span>
          <span className="text-[var(--brand-ink-admin)]">
            {PREVIEW_SUBJECT}
          </span>
        </div>

        <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--brand-cream-admin)]/40 p-3 text-[var(--brand-ink-admin)]">
          {body.map((line, i) => (
            <p key={i} className="leading-relaxed">
              {line}
            </p>
          ))}
          <a
            href={RESUME_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-xs font-medium text-[var(--brand-navy)] underline underline-offset-2 hover:text-[var(--brand-gold)]"
          >
            {RESUME_URL}
          </a>
        </div>

        {previouslySent && (
          <p className="rounded-[var(--radius-md)] border border-[var(--brand-gold)]/40 bg-[var(--brand-gold)]/[0.06] p-3 text-xs text-[var(--brand-ink-admin)]">
            Already sent a follow-up {row.lastFollowUpLabel}. Only send again if
            this applicant still needs a reminder.
          </p>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSend}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {pending ? "Sending…" : previouslySent ? "Send again" : "Send"}
        </button>
      </div>
    </ModalShell>
  );
}

function BulkConfirmModal({
  recipients,
  pending,
  onClose,
  onConfirm,
}: {
  recipients: InProgressRow[];
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const count = recipients.length;
  return (
    <ModalShell labelledBy="follow-up-bulk-title" onClose={onClose}>
      <h2
        id="follow-up-bulk-title"
        className="text-base font-semibold text-[var(--brand-navy)]"
      >
        Send application reminder?
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--brand-ink-admin)]">
        This will email each selected applicant a secure link to continue their
        saved application.
      </p>

      <p className="mt-4 text-xs font-medium uppercase tracking-[0.1em] text-[var(--brand-gray-admin)]">
        {count} {count === 1 ? "recipient" : "recipients"}
      </p>
      <ul className="mt-2 max-h-52 divide-y divide-[var(--border)] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)]">
        {recipients.map((r) => (
          <li
            key={r.id}
            className="flex items-center justify-between gap-3 px-3 py-2"
          >
            <span className="min-w-0 truncate text-sm font-medium text-[var(--brand-ink-admin)]">
              {r.name}
            </span>
            <span className="max-w-[55%] truncate text-xs text-[var(--brand-gray-admin)]">
              {r.email}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-[var(--brand-gray-admin)]">
        Emails are queued and sent individually over the next few minutes.
      </p>

      <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-4 py-2 text-sm font-medium text-[var(--brand-navy)] hover:border-[var(--brand-navy)]/40 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={pending}
          className="cursor-pointer rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-4 py-2 text-sm font-medium text-[var(--brand-cream-admin)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {pending
            ? "Sending…"
            : `Follow up with ${count} ${count === 1 ? "applicant" : "applicants"}`}
        </button>
      </div>
    </ModalShell>
  );
}
