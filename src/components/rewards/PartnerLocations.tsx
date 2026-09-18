import Link from "next/link";
import { redirect } from "next/navigation";
import { getOwnPartnerAccess } from "@/lib/rewards/partner-access";
import { getPartnerLocations } from "@/lib/rewards/partner-locations";

export async function PartnerLocations({ partner, offset }: { partner?: string; offset?: string }) {
  const access = await getOwnPartnerAccess();
  if (access.state === "unauthenticated") redirect("/auth/signin?next=/partners/portal/locations");
  if (access.state !== "ready") return <section className="partner-panel"><h1>Locations</h1><p role="alert">Partner access could not be loaded. Please refresh to retry.</p></section>;
  const active = access.assignments.filter(row => row.status === "active");
  const selected = partner ?? active[0]?.partner_id;
  const start = offset === undefined ? 0 : /^\d+$/.test(offset) ? Number(offset) : -1;
  const permitted = selected && active.some(row => row.partner_id === selected);
  const result = permitted ? await getPartnerLocations(selected, start) : null;
  if (result?.state === "unauthenticated") redirect("/auth/signin?next=/partners/portal/locations");
  const href = (id: string, n = 0) => `/partners/portal/locations?partner=${encodeURIComponent(id)}&offset=${n}`;
  return <><span className="portal-kicker">Partner workspace · Read-only</span><h1>Locations</h1>
    <p className="partner-portal__lede">Branch details from the Rewards API. Editing and publication are not enabled.</p>
    {active.length > 1 && <nav aria-label="Select partner" className="mb-5 flex flex-wrap gap-2">{active.map(row => <Link key={row.id} className="rounded-xl border bg-white p-3 text-sm break-all" aria-current={row.partner_id === selected ? "page" : undefined} href={href(row.partner_id)}>Partner {row.partner_id}</Link>)}</nav>}
    {access.hasMore && <p>Only your first 100 assignments are shown. Contact Accqui if a business is missing.</p>}
    <section className="partner-panel">
      {!result ? <><h2>No active access for this business</h2><p>Choose an assigned business or ask Accqui to check your access.</p></> : result.state === "ready" ? <>
        <h2>Business locations</h2><p className="break-all text-sm">Partner reference: {selected}</p>
        {result.items.length === 0 ? <p className="mt-4">No locations on this page.</p> : <ul className="divide-y">{result.items.map(item => <li className="py-5" key={item.id}><h3 className="font-semibold">{item.name}</h3><p>{item.address}</p><p>{item.postcode}</p><p className="mt-2 text-sm capitalize">{item.status}</p></li>)}</ul>}
        <nav aria-label="Locations pages" className="mt-4 flex gap-5">{start > 0 && <Link href={href(selected!, Math.max(0, start - 25))}>Previous</Link>}{result.items.length === 25 && start < 10000 && <Link href={href(selected!, Math.min(10000, start + 25))}>Next</Link>}</nav>
      </> : <div role="status"><h2>{result.state === "disabled" ? "Location access is not enabled yet" : result.state === "forbidden" ? "Business access could not be verified" : "Locations are unavailable"}</h2><p>{result.state === "forbidden" ? "Both your web assignment and your Rewards business membership must be active and match. No locations have been displayed." : "Please try again later. No sample locations have been substituted."}</p></div>}
    </section><p className="mt-5 text-sm">This page cannot award points, validate rewards, publish offers or change funding.</p>
  </>;
}
