// /admin/beta-cohort — the London beta cohort. Server Component.
//
// Invite waitlist members (or any email) to the first London cohort, watch
// invite state, and read the adoption numbers. The /admin layout gates the
// tree; we re-check authorizeAdmin() here (deletion-requests pattern) because
// every read on this page goes through the service role.
//
// The counts row is deliberately COUNT-only: move_in_records and
// move_in_photos have owner-only RLS with no admin SELECT, and this page
// never selects their content columns. Admin sees how many — never what.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { authorizeAdmin } from "@/lib/admin/guards";
import { BetaCohortPanel } from "@/components/admin/BetaCohortPanel";
import {
  getCohortCounts,
  listBetaInvites,
  listLondonWaitlistCandidates,
} from "./actions";

export const metadata: Metadata = {
  title: "Beta cohort",
  robots: { index: false, follow: false },
};

// Force-dynamic so invite states and counts always reflect now().
export const dynamic = "force-dynamic";

export default async function BetaCohortPage() {
  // Belt-and-braces: the /admin layout gates the tree, but this page reads via
  // the service role (no RLS backstop), so verify the admin session directly.
  const auth = await authorizeAdmin();
  if (!auth.ok) redirect("/");

  const [counts, invites, waitlistCandidates] = await Promise.all([
    getCohortCounts(),
    listBetaInvites(),
    listLondonWaitlistCandidates(),
  ]);

  const stats: { label: string; value: number | null }[] = [
    { label: "Invited", value: counts.invited },
    { label: "Accepted", value: counts.accepted },
    { label: "Records created", value: counts.records },
    { label: "Photos stored", value: counts.photos },
    { label: "PDFs exported", value: counts.exports },
  ];
  const anyCountFailed = stats.some((s) => s.value === null);

  return (
    <div className="space-y-8">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--brand-gold)]">
          London beta
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Beta cohort
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Invite the first London group to the move-in record, and watch how
          it&apos;s going. Record contents and photos are owner-only. This
          page counts them, it can never read them.
        </p>

        {/* Counts row — adoption at a glance. "—" means the count query
            failed, never zero: a failed read must not masquerade as none. */}
        <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {stats.map((s) => (
            <div
              key={s.label}
              className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
            >
              <dt className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                {s.label}
              </dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-[var(--brand-navy)]">
                {s.value ?? "—"}
              </dd>
            </div>
          ))}
        </dl>
        {anyCountFailed && (
          <p role="alert" className="mt-2 text-sm font-medium text-red-700">
            A dash means that count couldn&apos;t be read just now. Reload to
            retry. It does not mean zero.
          </p>
        )}
      </header>

      <BetaCohortPanel invites={invites} waitlistCandidates={waitlistCandidates} />
    </div>
  );
}
