"use client";

// Client island for the waitlist members table. The page (a Server Component)
// reads and shapes the rows; everything interactive lives here: search, two
// filters, the per-row verification control and welcome-email button, the CSV
// export, and the founder-only "send welcome to everyone unsent" button.
//
// Every control shows the server's own message after it runs and then
// refreshes the page data, so the table never claims a change that did not
// happen.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  exportWaitlistCsv,
  sendWelcomeToMember,
  sendWelcomeToUnsent,
  setInstagramVerification,
  type VerificationStatus,
} from "@/app/admin/waitlist/actions";

export type WaitlistMemberRow = {
  id: string;
  fullName: string | null;
  email: string;
  postcode: string | null;
  city: string | null;
  instagramHandle: string | null;
  verification: VerificationStatus | null;
  source: string;
  /** Pre-formatted join date. */
  joined: string;
  /** Latest welcome-email outcome for this address, or null if never attempted. */
  welcome: "sent" | "failed" | "skipped" | null;
  suppressed: boolean;
};

type SourceFilter = "all" | "giveaway" | "other";
type StatusFilter = "all" | VerificationStatus;

const SOURCE_LABELS: Record<string, string> = {
  "waitlist-giveaway": "Giveaway",
  "waitlist-review": "Review flow",
  "signup-hero-talentos": "Homepage hero",
  "signup-cta-talentos": "Homepage CTA",
};

const STATUS_STYLE: Record<VerificationStatus, string> = {
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  verified: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  rejected: "bg-red-50 text-red-800 ring-red-200",
};

export function WaitlistTable({
  rows,
  unsentCount,
  canBulkSend,
}: {
  rows: WaitlistMemberRow[];
  unsentCount: number;
  canBulkSend: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<SourceFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (source === "giveaway" && r.instagramHandle === null) return false;
      if (source === "other" && r.instagramHandle !== null) return false;
      if (status !== "all" && r.verification !== status) return false;
      if (!q) return true;
      return [r.fullName, r.email, r.postcode, r.city, r.instagramHandle]
        .some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [rows, query, source, status]);

  function run(id: string | null, work: () => Promise<{ ok: boolean; message: string }>) {
    setBusyId(id);
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await work();
        setNotice({ ok: res.ok, text: res.message });
        router.refresh();
      } catch (err) {
        setNotice({ ok: false, text: err instanceof Error ? err.message : "Something went wrong." });
      } finally {
        setBusyId(null);
      }
    });
  }

  function download() {
    run("export", async () => {
      const res = await exportWaitlistCsv();
      if (!res.ok) return res;
      const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `accqui-waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return { ok: true, message: `Exported ${res.rows} members.` };
    });
  }

  function bulkSend() {
    const ok = window.confirm(
      `Send the welcome email to ${unsentCount} member${unsentCount === 1 ? "" : "s"} who have never received one? This emails real people.`,
    );
    if (!ok) return;
    run("bulk", () => sendWelcomeToUnsent());
  }

  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
      <div className="flex flex-col gap-3 border-b border-[var(--border)] px-5 py-4 md:flex-row md:items-end md:justify-between md:px-6">
        <div>
          <h2 className="text-sm font-semibold text-[var(--brand-navy)]">Members</h2>
          <p className="mt-0.5 text-xs text-[var(--brand-gray-admin)]">
            Everyone on the list, newest first. Giveaway entrants show their Instagram handle and follow status.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={download}
            disabled={pending}
            className="rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--brand-navy)] hover:bg-[var(--brand-cream-admin)] disabled:opacity-50"
          >
            {busyId === "export" ? "Exporting…" : "Export CSV"}
          </button>
          {canBulkSend && (
            <button
              type="button"
              onClick={bulkSend}
              disabled={pending || unsentCount === 0}
              className="rounded-[var(--radius-md)] bg-[var(--brand-navy)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {busyId === "bulk"
                ? "Sending…"
                : unsentCount === 0
                  ? "Everyone has a welcome email"
                  : `Send welcome to ${unsentCount} unsent`}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2 border-b border-[var(--border)] px-5 py-3 md:flex-row md:items-center md:px-6">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, email, postcode, handle"
          aria-label="Search members"
          className="w-full rounded-[var(--radius-md)] border border-[var(--border)] px-3 py-1.5 text-sm md:max-w-xs"
        />
        <select
          value={source}
          onChange={(e) => setSource(e.target.value as SourceFilter)}
          aria-label="Filter by entry type"
          className="rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-2 py-1.5 text-sm"
        >
          <option value="all">All members</option>
          <option value="giveaway">Giveaway entrants</option>
          <option value="other">Email-only signups</option>
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          aria-label="Filter by follow status"
          className="rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-2 py-1.5 text-sm"
        >
          <option value="all">Any follow status</option>
          <option value="pending">Pending</option>
          <option value="verified">Verified</option>
          <option value="rejected">Rejected</option>
        </select>
        <span className="text-xs text-[var(--brand-gray-admin)] md:ml-auto">
          {visible.length} of {rows.length}
        </span>
      </div>

      {notice && (
        <p
          role="status"
          className={[
            "border-b px-5 py-2.5 text-sm md:px-6",
            notice.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900",
          ].join(" ")}
        >
          {notice.text}
        </p>
      )}

      {visible.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
          {rows.length === 0 ? "No one on the waitlist yet." : "No members match those filters."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                <th scope="col" className="py-3 pl-5 pr-3 font-medium md:pl-6">Member</th>
                <th scope="col" className="px-3 py-3 font-medium">Location</th>
                <th scope="col" className="px-3 py-3 font-medium">Instagram</th>
                <th scope="col" className="px-3 py-3 font-medium">Follow</th>
                <th scope="col" className="px-3 py-3 font-medium">Source</th>
                <th scope="col" className="px-3 py-3 font-medium">Joined</th>
                <th scope="col" className="py-3 pl-3 pr-5 font-medium md:pr-6">Welcome email</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {visible.map((r) => (
                <tr key={r.id} className="align-top text-[var(--brand-ink-admin)]">
                  <td className="py-3 pl-5 pr-3 md:pl-6">
                    <div className="font-medium text-[var(--brand-navy)]">{r.fullName ?? <span className="text-[var(--brand-gray-admin)]">No name</span>}</div>
                    <a href={`mailto:${r.email}`} className="text-xs text-[var(--brand-gray-admin)] underline-offset-2 hover:underline">
                      {r.email}
                    </a>
                    {r.suppressed && (
                      <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-800 ring-1 ring-red-200">
                        Suppressed
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 tabular-nums">
                    {r.postcode ?? r.city ?? <span className="text-[var(--brand-gray-admin)]">—</span>}
                  </td>
                  <td className="px-3 py-3">
                    {r.instagramHandle ? (
                      <a
                        href={`https://instagram.com/${r.instagramHandle}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--brand-navy)] underline-offset-2 hover:underline"
                      >
                        @{r.instagramHandle}
                      </a>
                    ) : (
                      <span className="text-[var(--brand-gray-admin)]">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {r.verification ? (
                      <label className="inline-flex items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_STYLE[r.verification]}`}>
                          {r.verification}
                        </span>
                        <select
                          value={r.verification}
                          disabled={pending && busyId === r.id}
                          aria-label={`Follow status for ${r.instagramHandle ?? r.email}`}
                          onChange={(e) =>
                            run(r.id, () => setInstagramVerification(r.id, e.target.value as VerificationStatus))
                          }
                          className="rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-1.5 py-1 text-xs"
                        >
                          <option value="pending">Pending</option>
                          <option value="verified">Verified</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </label>
                    ) : (
                      <span className="text-[var(--brand-gray-admin)]">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {SOURCE_LABELS[r.source] ?? r.source}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap tabular-nums">{r.joined}</td>
                  <td className="py-3 pl-3 pr-5 md:pr-6">
                    <div className="flex items-center gap-2">
                      <span
                        className={[
                          "rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1",
                          r.welcome === "sent"
                            ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                            : r.welcome === null
                              ? "bg-slate-50 text-slate-700 ring-slate-200"
                              : "bg-red-50 text-red-800 ring-red-200",
                        ].join(" ")}
                      >
                        {r.welcome ?? "not sent"}
                      </span>
                      <button
                        type="button"
                        onClick={() => run(r.id, () => sendWelcomeToMember(r.id))}
                        disabled={pending || r.suppressed}
                        className="rounded-[var(--radius-md)] border border-[var(--border)] bg-white px-2 py-1 text-xs font-medium text-[var(--brand-navy)] hover:bg-[var(--brand-cream-admin)] disabled:opacity-50"
                      >
                        {busyId === r.id ? "Working…" : r.welcome === "sent" ? "Resend" : "Send"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
