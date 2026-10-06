import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { AdminLoyaltyWorkspace } from "@/components/rewards/AdminLoyaltyWorkspace";
import { AdminLoyaltyError, adminLoyaltyEnabled, adminLoyaltyObservedAt, adminLoyaltyTransport } from "@/lib/rewards/admin-loyalty";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Merchant loyalty · Rewards", robots: { index: false, follow: false } };
export default async function AdminLoyaltyPage() {
  let code = "disabled";
  let data: Awaited<ReturnType<typeof adminLoyaltyTransport.list>> | undefined;
  if (adminLoyaltyEnabled()) {
    try { data = await adminLoyaltyTransport.list(); }
    catch (error) { code = error instanceof AdminLoyaltyError ? error.code : "unavailable"; }
  }
  return <div>
    <div className="rw-page-heading"><div><p className="rw-kicker">Daily workspace · Merchant loyalty</p>
      <h1 className="rw-page-title">Review the promise. Publish with care.</h1>
      <p className="rw-muted">Exact merchant-authored versions, durable reviews and protected reward offers. No points, funding or sales are inferred.</p></div>
      <Logo variant="wordmark" size="sm" asLink={false} />
    </div>
    <div className="rw-toolbar"><Link href="/admin/rewards/partners" className="rw-text-link">Business directory</Link>
      <Link href="/admin/rewards/club" className="rw-text-link">Club activity</Link>
      <form action="/admin/rewards/loyalty" method="get"><button className="rw-button rw-button-secondary" type="submit">Reload current records</button></form></div>
    {data ? <>
      <p className="rw-notice">Publication is a stored state, not proof that every live eligibility check passes. Current SQL roles, review windows, verified rent, source lifecycle and offer authority are rechecked by the API. Customer-declared spend is not verified sales.</p>
      {data.items.length === 0 ? <section className="rw-panel rw-empty"><h2>No merchant-reviewed programs returned</h2><p className="rw-muted">No sample programs or default commercial terms have been created.</p></section>
        : <><p className="rw-muted">{data.items.length} program versions returned{data.items.length === 100 ? " · bounded to 100; this is not a complete catalogue" : ""}.</p>
          <AdminLoyaltyWorkspace items={data.items} observedAt={adminLoyaltyObservedAt()} /></>}
    </> : <section className="rw-panel" role="status"><h2>{code === "disabled" ? "Loyalty controls are switched off" : code === "forbidden" ? "Super Admin access required" : "Loyalty records are unavailable"}</h2>
      <p className="rw-muted">No publication, review, revoked status or empty counts have been substituted. Current Rewards identity, SQL grant and private service configuration are required.</p></section>}
  </div>;
}
