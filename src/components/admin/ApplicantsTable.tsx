"use client";

// Client island for the applications pipeline table. The list page (a Server
// Component) fetches, filters, sorts and formats the rows, then hands this
// island a minimal DTO; everything interactive lives here: per-row
// checkboxes, select-all-on-page, and the BulkActionsBar that mounts once a
// selection exists. Selection state is deliberately local — it resets on
// navigation/refresh so a stale selection can never feed a bulk action after
// the underlying rows have changed.
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { BulkActionsBar } from "@/components/admin/BulkActionsBar";
import type { ApplicationStatus } from "@/lib/admin/status";

export type ApplicantRow = {
  id: string;
  fullName: string;
  email: string | null;
  /** Pre-formatted role summary ("Engineering, Design" or "—"). */
  roles: string;
  status: ApplicationStatus;
  score: number | null;
  /** Pre-formatted submission date, or null to render "—". */
  submitted: string | null;
  /** Detail link carrying the current list context (status/q/sort/page). */
  href: string;
};

export function ApplicantsTable({ rows }: { rows: ApplicantRow[] }) {
  const router = useRouter();
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const headerCheckbox = useRef<HTMLInputElement>(null);

  // Only ids still present in the rendered rows count as selected — if the
  // rows change underneath (filter change, refresh), stale ids fall away
  // instead of being silently included in a bulk action.
  const selectedRows = useMemo(
    () => rows.filter((r) => selectedIds.has(r.id)),
    [rows, selectedIds],
  );
  const allSelected = rows.length > 0 && selectedRows.length === rows.length;
  const someSelected = selectedRows.length > 0 && !allSelected;

  // `indeterminate` is a DOM property, not an attribute — set it imperatively.
  useEffect(() => {
    if (headerCheckbox.current) {
      headerCheckbox.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  function toggleRow(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  }

  return (
    <div className="space-y-4">
      {selectedRows.length > 0 && (
        <BulkActionsBar
          selected={selectedRows.map((r) => ({
            id: r.id,
            fullName: r.fullName,
            email: r.email,
            status: r.status,
          }))}
          onDone={() => {
            setSelectedIds(new Set());
            router.refresh();
          }}
        />
      )}

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
        {/* Phase 4 audit fix (preserved): wrap the table in overflow-x-auto so
            it scrolls horizontally on narrow admin mobile widths instead of
            being clipped by the parent's overflow-hidden. */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                <th scope="col" className="w-12 py-3 pl-5 pr-1">
                  <input
                    ref={headerCheckbox}
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="Select all applications on this page"
                    className="h-4 w-4 cursor-pointer accent-[var(--brand-navy)]"
                  />
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Candidate
                </th>
                <th
                  scope="col"
                  className="hidden px-4 py-3 font-medium md:table-cell"
                >
                  Role(s)
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Status
                </th>
                <th
                  scope="col"
                  className="hidden px-4 py-3 text-right font-medium sm:table-cell"
                >
                  AI score
                </th>
                <th
                  scope="col"
                  className="hidden px-6 py-3 text-right font-medium lg:table-cell"
                >
                  Submitted
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row) => {
                const isSelected = selectedIds.has(row.id);
                return (
                  <tr
                    key={row.id}
                    className={[
                      "group cursor-pointer transition-colors hover:bg-[var(--brand-cream-admin)]/60",
                      isSelected ? "bg-[var(--brand-gold)]/5" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {/* Checkbox cell — deliberately NOT wrapped in the row
                        link, so ticking never navigates. */}
                    <td className="py-3.5 pl-5 pr-1">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleRow(row.id)}
                        aria-label={`Select ${row.fullName}`}
                        className="h-4 w-4 cursor-pointer accent-[var(--brand-navy)]"
                      />
                    </td>
                    <td className="px-3 py-3.5">
                      <Link href={row.href} className="block">
                        <span className="font-medium text-[var(--brand-ink-admin)] group-hover:text-[var(--brand-navy)]">
                          {row.fullName}
                        </span>
                        <span className="block truncate text-xs text-[var(--brand-gray-admin)]">
                          {row.email}
                        </span>
                      </Link>
                    </td>
                    <td className="hidden px-4 py-3.5 text-[var(--brand-gray-admin)] md:table-cell">
                      <Link
                        href={row.href}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        {row.roles}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5">
                      <Link
                        href={row.href}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        <StatusBadge status={row.status} />
                      </Link>
                    </td>
                    <td className="hidden px-4 py-3.5 text-right tabular-nums sm:table-cell">
                      <Link
                        href={row.href}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        {row.score != null ? (
                          <span className="font-medium text-[var(--brand-navy)]">
                            {row.score}
                          </span>
                        ) : (
                          <span className="text-[var(--brand-gray-admin)]">
                            —
                          </span>
                        )}
                      </Link>
                    </td>
                    <td className="hidden px-6 py-3.5 text-right text-xs text-[var(--brand-gray-admin)] lg:table-cell">
                      <Link
                        href={row.href}
                        className="block"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        {row.submitted ?? "—"}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
