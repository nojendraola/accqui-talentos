// Admin "Restart London" invite campaign screen.
//
// Lets an admin import a CSV of cold cross-company recipients and send them a
// one-off "restart-london-invite" email. This page is READ-ONLY: it only reads
// the live counts and a page of recipient rows (both via the recipients lib,
// which uses the service-role client internally) and hands them to the client
// island. Every actual send happens through the server actions in
// ./actions.ts, each of which re-checks requireAdmin(). Admin-only access is
// already enforced by src/app/admin/layout.tsx (non-admins are redirected).

import { RestartLondonCampaign } from "@/components/admin/RestartLondonCampaign";
import {
  listRecipients,
  recipientCounts,
} from "@/lib/restart-london/recipients";

export const dynamic = "force-dynamic"; // always reflect the live recipient list

const PAGE_SIZE = 50;

// searchParams is a promise in this Next version (see node_modules/next docs).
type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** Read a single string from a search param that may be string | string[]. */
function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export default async function RestartLondonPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const search = firstParam(sp.search).trim();
  const parsedPage = Number.parseInt(firstParam(sp.page), 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const [counts, { rows, total }] = await Promise.all([
    recipientCounts(),
    listRecipients({ page, pageSize: PAGE_SIZE, search: search || undefined }),
  ]);

  const resendConfigured = Boolean(process.env.RESEND_API_KEY);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Restart London
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          Import the recipient list and send the Restart London invite. Each
          send is one individual email. Unsubscribes and invalid addresses are
          left out automatically.
        </p>
      </header>

      {/* Live counts across the whole list (not just the current page). */}
      <section
        aria-label="Recipient counts"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7"
      >
        {(
          [
            { label: "Total", value: counts.total },
            { label: "Valid", value: counts.valid },
            { label: "Invalid", value: counts.invalid },
            { label: "Suppressed", value: counts.suppressed },
            { label: "Sent", value: counts.sent },
            { label: "Pending", value: counts.pending },
            { label: "Corrected", value: counts.corrected },
          ] as const
        ).map((stat) => (
          <div
            key={stat.label}
            className="rounded-[var(--radius-card)] border border-[var(--border)] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
          >
            <div className="text-2xl font-semibold tabular-nums text-[var(--brand-navy)]">
              {stat.value}
            </div>
            <div className="mt-0.5 text-xs font-medium uppercase tracking-wide text-[var(--brand-gray-admin)]">
              {stat.label}
            </div>
          </div>
        ))}
      </section>

      {/* Compliance reminder for a cold cross-company send. */}
      <div
        role="note"
        className="rounded-[var(--radius-card)] border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
      >
        <strong>Cold cross-company send.</strong> Confirm a lawful basis and that
        your Resend plan allows this volume. Unsubscribes and invalid addresses
        are auto-excluded.
      </div>

      {counts.total === 0 ? (
        <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]">
          <p className="px-6 py-10 text-center text-sm text-[var(--brand-gray-admin)]">
            No recipients yet. Import the CSV to begin.
          </p>
        </section>
      ) : (
        <RestartLondonCampaign
          rows={rows}
          total={total}
          counts={counts}
          page={page}
          resendConfigured={resendConfigured}
        />
      )}
    </div>
  );
}
