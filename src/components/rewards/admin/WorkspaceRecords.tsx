import Link from "next/link";
import { ArrowLeft, ArrowRight, FileSearch, Filter } from "lucide-react";
import { listWorkspaceRecords } from "@/lib/rewards/admin-workspace";
import { WORKSPACE_STATUSES, formatWorkspaceCount, workspaceQuery, type WorkspaceResource, type WorkspaceMember, type WorkspaceRent, type WorkspaceLedger, type WorkspaceRedemption } from "@/lib/rewards/admin-workspace-contract";

const info = {
  members: { title: "Your Rewards members", description: "Live account status and authoritative point balances. Careers accounts stay separate." },
  rent: { title: "Rent evidence, organised", description: "Follow submitted rent evidence, rental months and service-confirmed outcomes." },
  ledger: { title: "Every point has a story", description: "Inspect the append-only ledger without editing history or creating a second balance." },
  redemptions: { title: "Rewards in action", description: "Follow points-funded voucher reservations and redemption outcomes from the authoritative service." },
};

const label = (value: string) => value.replaceAll("_", " ");
const short = (value: string) => value.slice(0, 8);
function time(value: string) { return new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }); }
function memberLink(id: string) { return <Link className="rw-text-link" href={`/admin/rewards/members?search=${id}`} title={id}>Member {short(id)}</Link>; }

export async function WorkspaceRecords({ resource, searchParams }: {
  resource: WorkspaceResource; searchParams: Record<string, string | string[] | undefined>;
}) {
  const query = workspaceQuery(resource, searchParams);
  const result = query ? await listWorkspaceRecords(resource, query) : null;
  const page = result?.state === "ready" ? result.data : null;
  const next = new URLSearchParams();
  if (query?.status) next.set("status", query.status);
  if (query?.search) next.set("search", query.search);
  if (page?.nextCursor) next.set("cursor", page.nextCursor);
  const columns = resource === "members" ? ["Member reference", "Status", "Joined · London", "Confirmed", "Pending", "Available"]
    : resource === "rent" ? ["Submission", "Member", "Rent month", "Declared rent", "Status", "Submitted · London"]
    : resource === "ledger" ? ["Entry", "Member", "Activity", "Points", "Status", "Recorded · London"]
    : ["Redemption", "Member", "Business / offer", "Points cost", "Status", "Reserved · London"];
  return <>
    <div className="rw-page-heading"><div><p className="rw-kicker">Rewards operations · {resource}</p><h1 className="rw-page-title">{info[resource].title}</h1><p className="rw-muted">{info[resource].description}</p></div><Link href="/admin/rewards" className="rw-button rw-button-secondary"><ArrowLeft size={15} aria-hidden /> Workspace</Link></div>
    <section className="rw-panel">
      <form method="get" className="rw-toolbar"><label>Find by {resource === "members" ? "member" : "record or member"} reference<input name="search" placeholder="Paste the full UUID" maxLength={36} defaultValue={typeof searchParams.search === "string" ? searchParams.search : ""} /></label><label>Status<select name="status" defaultValue={query?.status ?? ""}><option value="">All statuses</option>{WORKSPACE_STATUSES[resource].map((status) => <option key={status} value={status}>{label(status)}</option>)}</select></label><button className="rw-button" type="submit"><Filter size={14} aria-hidden /> Apply filters</button><Link className="rw-text-link" href={`/admin/rewards/${resource}`}>Clear</Link></form>
      {!query ? <p className="rw-notice" role="alert">Use a complete UUID reference and one of the listed statuses. Clear the filters to start again.</p> : !page ? <div className="rw-empty" role="status"><FileSearch size={30} aria-hidden /><h2>{result?.state === "forbidden" ? "Super Admin access required" : result?.state === "disabled" ? "This reader is switched off" : "Records could not be loaded"}</h2><p>No data has been changed. Your filter stays in place; refresh to retry.</p></div> : page.items.length === 0 ? <div className="rw-empty"><FileSearch size={30} aria-hidden /><h2>No matching records</h2><p>{query.search || query.status ? "Try a different reference or clear the filters." : "Records will appear here when activity is recorded."}</p></div> : <div className="rw-table-wrap"><table className="rw-table"><thead><tr>{columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead><tbody>{page.items.map((entry) => {
        if (resource === "members") { const item = entry as WorkspaceMember; return <tr key={item.id}><td title={item.id}><strong>{short(item.id)}</strong></td><td><span className="rw-pill">{label(item.status)}</span></td><td>{time(item.joinedAt)}</td><td>{formatWorkspaceCount(item.balances.confirmedPoints)}</td><td>{formatWorkspaceCount(item.balances.pendingPoints)}</td><td><strong>{formatWorkspaceCount(item.balances.availablePoints)}</strong></td></tr>; }
        if (resource === "rent") { const item = entry as WorkspaceRent; return <tr key={item.id}><td title={item.id}><strong>{short(item.id)}</strong></td><td>{memberLink(item.memberId)}</td><td>{item.rentalMonth}</td><td>{(item.amountPence / 100).toLocaleString("en-GB", { style: "currency", currency: item.currency })}</td><td><span className="rw-pill">{label(item.status)}</span></td><td>{time(item.submittedAt)}</td></tr>; }
        if (resource === "ledger") { const item = entry as WorkspaceLedger; return <tr key={item.id}><td title={item.id}>{short(item.id)}</td><td>{memberLink(item.memberId)}</td><td>{label(item.eventType).replaceAll(".", " · ")}</td><td><strong>{item.deltaPoints > 0 ? "+" : ""}{formatWorkspaceCount(item.deltaPoints)}</strong></td><td><span className="rw-pill">{label(item.status)}</span></td><td>{time(item.createdAt)}</td></tr>; }
        const item = entry as WorkspaceRedemption;
        return <tr key={item.id}><td title={item.id}>{short(item.id)}</td><td>{memberLink(item.memberId)}</td><td><Link className="rw-text-link" href={`/admin/rewards/partners?business=${item.partnerId}`}>Business {short(item.partnerId)}</Link><small className="block rw-muted" title={item.offerId}>Offer {short(item.offerId)}</small></td><td>{formatWorkspaceCount(item.pointsCost)}</td><td><span className="rw-pill">{label(item.status)}</span></td><td>{time(item.reservedAt)}</td></tr>;
      })}</tbody></table></div>}
      {page && <div className="rw-pagination"><span>{page.items.length} records · indexed reference order, not chronological</span>{page.nextCursor && <Link className="rw-button rw-button-secondary" href={`/admin/rewards/${resource}?${next}`}>Next records <ArrowRight size={14} aria-hidden /></Link>}</div>}
    </section>
    {resource === "rent" && <p className="rw-notice">This workspace shows submission metadata only. Documents remain private. Manual document review and awards are not available through this reader; no approval or points movement is implied by a status display.</p>}
    {resource === "redemptions" && <p className="rw-notice">These records cover points-funded vouchers, not zero-point customer redemptions during the pilot. <Link className="rw-text-link" href="/offers-desk">Open the separate pilot voucher desk</Link> for its guarded distribution workflow.</p>}
    {resource === "ledger" && <p className="rw-muted" style={{ marginTop: 18 }}>Balances and ledger history cannot be edited here. Rule changes affect future awards only and remain behind the existing governed controls.</p>}
  </>;
}
