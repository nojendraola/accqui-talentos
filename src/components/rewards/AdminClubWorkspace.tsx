import Link from "next/link";
import { ArrowRight, Filter, Gift } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { formatWorkspaceCount } from "@/lib/rewards/admin-workspace-contract";
import {
  adminClubQuery, adminClubFilters, getAdminClubWorkspace, CLUB_ADMIN_SPEND_LABELS, CLUB_ADMIN_STATUSES,
  type AdminClubActivity, type AdminClubQuery,
} from "@/lib/rewards/admin-club-workspace";

const PATH = "/admin/rewards/club";
function when(value: string) {
  return new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });
}
function reference(id: string, type: "member" | "partner" | "offer") {
  const params = new URLSearchParams({ [`${type}Id`]: id });
  const title = type === "member" ? "Member" : type === "partner" ? "Business" : "Offer";
  return <Link href={`${PATH}?${params}`} className="rw-text-link" title={id}>{title} {id.slice(0, 8)}</Link>;
}
function status(item: AdminClubActivity, end: string) {
  if (item.status === "honoured") return "Business honoured";
  return Date.parse(item.liveUntil) <= Date.parse(end) ? "Activation expired · retained" : "Customer activated";
}
function unavailable(state: string) {
  return state === "disabled" ? "Club activity reader is switched off"
    : state === "forbidden" ? "Super Admin access required" : "Club activity is unavailable";
}
function continuation(query: AdminClubQuery, cursor: string, periodEnd: string) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...adminClubFilters(query), limit: query.limit, periodEnd, cursor })) {
    if (value !== undefined) params.set(key, value);
  }
  return `${PATH}?${params}`;
}

/** Server component for Main's /admin/rewards/club page inside RewardsAdminShell.
 * GET filters only; authority and DTO validation stay in the existing reader.
 */
export async function AdminClubWorkspace({ searchParams = {} }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const query = adminClubQuery(searchParams);
  const snapshot = query ? await getAdminClubWorkspace(query) : null;
  const page = snapshot?.activity.state === "ready" ? snapshot.activity.data : null;
  const summary = snapshot?.summary.state === "ready" ? snapshot.summary.data : null;
  const metrics = summary ? [
    ["Customer activations", summary.activationCount, "Member action; no purchase implied"],
    ["Business honoured", summary.honouredCount, "Benefits reported by the business"],
    ["Unique members", summary.uniqueMembers, "Members with an activation in this cohort"],
    ["Repeat members", summary.repeatMembers, "At least two honoured benefits in this cohort"],
  ] : [];
  const fields = [["memberId", "Member"], ["partnerId", "Business"], ["offerId", "Offer"]] as const;
  return <>
    <div className="rw-page-heading"><div><p className="rw-kicker">Rewards operations · Club · read only</p><h1 className="rw-page-title">Club activity, together</h1><p className="rw-muted">Customer activations and business-reported benefits across the Renter Club.</p></div><Logo variant="wordmark" size="sm" asLink={false} ariaLabel="Accqui" /></div>
    <section className="rw-panel" style={{ padding: 20, marginBottom: 24 }} aria-label="Filter Club activity">
      <form method="get" action={PATH} className="rw-toolbar">
        {fields.map(([key, label]) => <label key={key}>{label} reference<input name={key} placeholder="Full UUID" maxLength={36} defaultValue={typeof searchParams[key] === "string" ? searchParams[key] : ""} /></label>)}
        <label>Status<select name="status" defaultValue={query?.status ?? ""}><option value="">All statuses</option>{CLUB_ADMIN_STATUSES.map((value) => <option key={value} value={value}>{value === "honoured" ? "Business honoured" : "Customer activated"}</option>)}</select></label>
        <button type="submit" className="rw-button"><Filter size={14} aria-hidden /> Apply filters</button><Link className="rw-text-link" href={PATH}>Clear</Link>
      </form>
    </section>
    {!query ? <p className="rw-notice" role="alert">Use full UUID references and a listed status. Clear filters to start again.</p>
      : !page ? <section className="rw-panel rw-empty" role="status"><Gift size={30} aria-hidden /><h2>{unavailable(snapshot?.activity.state ?? "unavailable")}</h2><p>No activity counts are available. Refresh to retry.</p></section>
        : <>
          <p className="rw-muted" style={{ margin: "20px 0" }}>30-day activation cohort · {when(page.periodStart)} to {when(page.periodEnd)} · London time. Start inclusive, end exclusive. Active, non-erased members and active businesses only.</p>
          {summary ? <><div className="rw-stat-grid">{metrics.map(([label, total, description]) => <article className="rw-panel rw-stat" key={label}><span className="rw-stat-label">{label}</span><strong style={{ overflowWrap: "anywhere" }}>{formatWorkspaceCount(total)}</strong><small>{description}</small></article>)}</div>
            <section className="rw-panel" style={{ padding: 20, marginBottom: 24 }} aria-labelledby="club-spend-title"><h2 id="club-spend-title">Optional self-reported spend bands</h2><p className="rw-muted">{formatWorkspaceCount(summary.declaredSpendCount)} member reports. These bands do not establish revenue, payments or savings.</p><dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" style={{ marginTop: 16 }}>{Object.entries(summary.spendBands).map(([band, total]) => <div key={band}><dt className="rw-muted">{CLUB_ADMIN_SPEND_LABELS[band as keyof typeof CLUB_ADMIN_SPEND_LABELS]}</dt><dd style={{ margin: "6px 0 0", fontWeight: 600, overflowWrap: "anywhere" }}>{formatWorkspaceCount(total)}</dd></div>)}</dl></section></>
            : <p className="rw-notice" role="status">Aggregate counts are unavailable. The records below are a page of activity, not totals.</p>}
          <section className="rw-panel" aria-labelledby="club-records-title"><div style={{ padding: 20 }}><h2 id="club-records-title">Recorded activity</h2><p className="rw-muted">Indexed reference order, not chronological. Counts cover the full filtered cohort; they are not calculated from this page.</p></div>
            {page.items.length === 0 ? <div className="rw-empty"><h3>No matching Club activity</h3><p>Try another reference or clear the filters.</p></div> : <>
              <div className="rw-table-wrap hidden md:block"><table className="rw-table"><caption className="sr-only">Club activations and recorded outcomes · London time</caption><thead><tr>{["Activation", "Member", "Business / offer", "Activated · London", "Recorded outcome", "Self-reported band"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{page.items.map((item) => <tr key={item.id}><td title={item.id}><strong>{item.id.slice(0, 8)}</strong></td><td>{reference(item.memberId, "member")}</td><td>{reference(item.partnerId, "partner")}<small className="block">{reference(item.offerId, "offer")}</small></td><td><time dateTime={item.activatedAt}>{when(item.activatedAt)}</time><small className="block rw-muted">Live until {when(item.liveUntil)}</small></td><td><span className="rw-pill">{status(item, page.periodEnd)}</span>{item.honouredAt && <small className="block rw-muted">{when(item.honouredAt)}</small>}</td><td>{item.spendBand ? CLUB_ADMIN_SPEND_LABELS[item.spendBand] : "Not reported"}{item.spendReportedAt && <small className="block rw-muted">{when(item.spendReportedAt)}</small>}</td></tr>)}</tbody></table></div>
              <ul className="grid gap-4 p-4 md:hidden" aria-label="Club activity cards">{page.items.map((item) => <li key={item.id} className="rw-panel p-4"><p className="rw-kicker" title={item.id}>Activation {item.id.slice(0, 8)}</p><p className="mt-2"><span className="rw-pill">{status(item, page.periodEnd)}</span></p><div className="flex flex-wrap gap-3 mt-3">{reference(item.memberId, "member")}{reference(item.partnerId, "partner")}{reference(item.offerId, "offer")}</div><dl className="mt-3 grid gap-3 text-sm"><div><dt className="rw-muted">Activated · London</dt><dd><time dateTime={item.activatedAt}>{when(item.activatedAt)}</time></dd></div><div><dt className="rw-muted">Live until · London</dt><dd>{when(item.liveUntil)}</dd></div>{item.honouredAt && <div><dt className="rw-muted">Business honoured · London</dt><dd>{when(item.honouredAt)}</dd></div>}<div><dt className="rw-muted">Self-reported spend</dt><dd>{item.spendBand ? CLUB_ADMIN_SPEND_LABELS[item.spendBand] : "Not reported"}{item.spendReportedAt && <small className="block rw-muted">Reported {when(item.spendReportedAt)}</small>}</dd></div></dl></li>)}</ul>
            </>}
            <div className="rw-pagination"><span>{page.items.length} records on this page</span>{page.nextCursor && <Link className="rw-button rw-button-secondary" href={continuation(query, page.nextCursor, page.periodEnd)}>Next activity <ArrowRight size={14} aria-hidden /></Link>}</div>
          </section>
          <p className="rw-notice" style={{ marginTop: 20 }}>An activation records a member action. Honouring records a business report. Neither verifies a purchase. Reset the filters to refresh; records can change between pages.</p>
        </>}
  </>;
}
