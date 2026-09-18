import Link from "next/link";
import { redirect } from "next/navigation";
import { getOwnPartnerAccess, getAdminPartnerAccessSummary } from "@/lib/rewards/partner-access";
import { rewardsAdminSections } from "@/lib/rewards/catalogue";
import { partnerOnboardingStatus } from "@/lib/rewards/partner-onboarding";

export async function PartnerAccessStatus({ title }: { title: string }) {
  const access = await getOwnPartnerAccess();
  if (access.state === "unauthenticated") redirect("/auth/signin?next=/partners/portal");
  return <><span className="portal-kicker">Partner workspace · Read-only</span><h1>{title}</h1>
    <p className="partner-portal__lede">See your invitation status and next step. Location reads require a separate business membership check; editing and financial operations remain unavailable.</p>
    <section className="partner-panel"><h2>Your partner access</h2>
      {access.state !== "ready" ? <p role="alert">We couldn’t load your access. Please refresh to try again.</p> : <>
        {access.assignments.length === 0 ? <p>No partner access has been assigned to this account. <Link href="/partners">Explore becoming a partner</Link>.</p> :
          <ul>{access.assignments.map((row) => {
            const status = partnerOnboardingStatus(row.status);
            return <li key={row.id} className="border-b py-4">
              <h3 className="font-semibold">{status.title}</h3>
              <p className="break-all">Partner reference: {row.partner_id}</p>
              <p>Role: {row.role} · Assignment: {row.status}</p>
              <p>{status.detail}</p>
              {status.showLocationsLink && <Link className="mt-3 inline-block underline" prefetch={false} href={`/partners/portal/locations?partner=${encodeURIComponent(row.partner_id)}`}>Check business locations</Link>}
            </li>;
          })}</ul>}
        {access.hasMore && <p>Showing your first 100 assignments. Contact Accqui for additional assignments.</p>}
      </>}
    </section><section className="partner-panel mt-5"><h2>How partner setup works</h2>
      <ol className="list-decimal space-y-3 pl-5"><li>Accqui reviews the business and the person authorised to represent it.</li><li>An invitation identifies one business, one account and an approved role. It does not grant access by itself.</li><li>Access must be activated and match in both systems before locations can be read.</li></ol>
      <p className="mt-4">Inviting teammates and accepting invitations online are not enabled yet. No invitation email has been sent by this page.</p>
      <Link className="mt-3 inline-block underline" href="mailto:partners@accqui.com?subject=Accqui%20partner%20access">Contact the Accqui partner team</Link>
    </section><section className="partner-panel mt-5"><h2>Operations connection pending</h2><p>Offers, visit validation, customer insights, journeys and settlement are unavailable here. Even an active web assignment does not authorise these operations until the Rewards API verifies the matching business membership.</p><p>No business performance or financial figures are being estimated.</p></section>
  </>;
}

export async function AdminPartnerAccessStatus({ title }: { title: string }) {
  const access = await getAdminPartnerAccessSummary();
  if (access.state === "unauthenticated") redirect("/auth/signin?next=/admin/rewards");
  if (access.state === "forbidden") redirect("/");
  return <><p className="text-xs uppercase tracking-widest">Rewards administration · Read-only</p><h1 className="mt-2 text-3xl font-bold">{title}</h1>
    <nav aria-label="Rewards operations" className="mt-5 flex flex-wrap gap-3">{Object.entries(rewardsAdminSections).map(([key, info]) => <Link className="rounded-lg border bg-white px-3 py-2 text-sm" href={`/admin/rewards/${key}`} key={key}>{info.title}</Link>)}</nav>
    <section className="mt-6 rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">Partner web access assignments</h2><p className="mt-2 text-sm">Live access records, not a count of businesses, customers or approved applications.</p>
      {access.state !== "ready" ? <p role="alert" className="mt-4">Access counts are unavailable. Refresh to try again; no figures have been substituted.</p> :
        <dl className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">{access.counts.map(({ status, count }) => <div key={status}><dt className="capitalize">{status}</dt><dd className="text-3xl font-semibold">{count}</dd></div>)}</dl>}
    </section><section className="mt-5 rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">Rewards operations not connected</h2><p className="mt-2">Partner approval, ledger oversight, rent review, risk queues and settlement require the separate Rewards API operations authorisation. No financial actions are enabled on these pages.</p><Link className="mt-4 inline-block underline" href="/admin/rewards">Rewards overview</Link></section>
  </>;
}
