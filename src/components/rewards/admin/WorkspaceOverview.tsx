import Link from "next/link";
import { ArrowRight, Building2, FileCheck2, Gift, ReceiptText, ShieldCheck, Sparkles, Users } from "lucide-react";
import { getWorkspaceSummary, workspaceAdminCredential } from "@/lib/rewards/admin-workspace";
import { listAdminBusinesses, listAdminAudit } from "@/lib/rewards/web-admin-ops";
import { formatWorkspaceCount, totalWorkspaceCounts } from "@/lib/rewards/admin-workspace-contract";

export async function WorkspaceOverview() {
  const credential = await workspaceAdminCredential();
  const [summary, businesses, audit] = await Promise.all([
    getWorkspaceSummary(),
    credential.state === "ready" ? listAdminBusinesses(credential.data) : Promise.resolve(null),
    credential.state === "ready" ? listAdminAudit(credential.data) : Promise.resolve(null),
  ]);
  const counts = summary.state === "ready" ? summary.data.counts : null;
  const catalogue = businesses?.state === "ok" ? businesses.data : null;
  const events = audit?.state === "ok" ? audit.data.slice(0, 4) : null;
  const live = catalogue?.filter((business) => business.published && business.status === "active");
  const blocked = catalogue?.filter((business) => !business.ready && !business.published).length;
  const stats = [
    { title: "Published businesses", value: live ? String(live.length) : null, copy: catalogue?.length === 100 ? "Within the first 100 businesses" : "Active, publicly visible businesses", href: "/admin/rewards/partners", Icon: Building2 },
    { title: "Members", value: counts ? totalWorkspaceCounts(counts.members) : null, copy: "Rewards accounts across all statuses", href: "/admin/rewards/members", Icon: Users },
    { title: "Rent submissions", value: counts ? totalWorkspaceCounts(counts.rent) : null, copy: "Evidence submitted to the Rewards service", href: "/admin/rewards/rent", Icon: FileCheck2 },
    { title: "Redemption records", value: counts ? totalWorkspaceCounts(counts.redemptions) : null, copy: "Points-funded vouchers · excludes pilot taps", href: "/admin/rewards/redemptions", Icon: Gift },
  ];
  return <>
    <div className="rw-page-heading"><div><p className="rw-kicker">Your daily workspace</p><h1 className="rw-page-title">A little clarity. A lot of control.</h1><p className="rw-muted">Your businesses, renters and rewards—one organised place to get things done.</p></div><Link className="rw-button" href="/admin/rewards/partners#business-access"><Building2 size={16} aria-hidden /> Add a business</Link></div>
    <div className="rw-stat-grid">{stats.map(({ title, value, copy, href, Icon }) => <Link className="rw-panel rw-stat" href={href} key={title}><span className="rw-stat-label">{title}<Icon size={17} aria-hidden /></span><strong>{value === null ? "—" : formatWorkspaceCount(value)}</strong><small>{value === null ? "Live data unavailable" : copy}</small></Link>)}</div>
    {summary.state !== "ready" && <p className="rw-notice" role="status">Member, rent and redemption totals could not be loaded. Business controls may still be available below. Missing data is not a zero.</p>}
    <div className="rw-overview-grid">
      <section className="rw-panel"><div className="rw-panel-heading"><h2>Start here today</h2><span className="rw-pill">Quick actions</span></div>
        <Link className="rw-action-row" href="/admin/rewards/rent"><span className="rw-action-icon"><FileCheck2 size={18} aria-hidden /></span><div><strong>Check rent evidence</strong><small>{counts ? `${formatWorkspaceCount(counts.rent.processing)} processing · ${formatWorkspaceCount(counts.rent.more_information_required)} need more information` : "Open submission status and monthly rent records"}</small></div><ArrowRight size={17} aria-hidden /></Link>
        <Link className="rw-action-row" href="/admin/rewards/partners"><span className="rw-action-icon"><Building2 size={18} aria-hidden /></span><div><strong>Prepare your next business launch</strong><small>{blocked === undefined ? "Review locations, access and publication readiness" : `${blocked} unpublished businesses have readiness checks to resolve`}</small></div><ArrowRight size={17} aria-hidden /></Link>
        <Link className="rw-action-row" href="/admin/rewards/messages"><span className="rw-action-icon"><ReceiptText size={18} aria-hidden /></span><div><strong>Check customer email delivery</strong><small>Review queued, failed and sent messages</small></div><ArrowRight size={17} aria-hidden /></Link>
        <Link className="rw-action-row" href="/admin/rewards/audit"><span className="rw-action-icon"><ShieldCheck size={18} aria-hidden /></span><div><strong>See what changed</strong><small>Follow the immutable activity trail</small></div><ArrowRight size={17} aria-hidden /></Link>
      </section>
      <section className="rw-panel"><div className="rw-panel-heading"><h2>Your business directory</h2><Link className="rw-text-link" href="/admin/rewards/partners">View all <ArrowRight size={14} aria-hidden /></Link></div>
        {catalogue?.length ? catalogue.slice(0, 4).map((business) => <Link className="rw-action-row" key={business.id} href={`/admin/rewards/partners?business=${business.id}`}><span className="rw-action-icon"><Building2 size={18} aria-hidden /></span><div><strong>{business.name}</strong><small>{business.category} · {business.activeOfferCount} active offers</small></div><span className="rw-pill">{business.published ? "Published" : "Private"}</span></Link>) : <div className="rw-empty"><Building2 size={28} aria-hidden /><h2>{catalogue ? "Your first business starts here" : "Directory unavailable"}</h2><p>{catalogue ? "Create a private profile, add an offer, then publish when ready." : "Refresh the workspace or open Businesses to check service availability."}</p></div>}
      </section>
    </div>
    <section className="rw-ai-banner"><Sparkles size={30} aria-hidden /><div><h2>The deal is agreed. Let’s make it an offer.</h2><p>Paste a partner’s message. Vertex Gemini prepares the details for you to review and save as a draft.</p></div><Link href="/admin/rewards/offers" className="rw-button">Open deal assistant <ArrowRight size={15} aria-hidden /></Link></section>
    <section className="rw-panel" style={{ marginTop: 24 }}><div className="rw-panel-heading"><h2>Latest activity</h2><Link className="rw-text-link" href="/admin/rewards/audit">Full activity log <ArrowRight size={14} aria-hidden /></Link></div>{events?.length ? <div className="rw-table-wrap"><table className="rw-table"><thead><tr><th scope="col">Operation</th><th scope="col">Outcome</th><th scope="col">Time · London</th></tr></thead><tbody>{events.map((event) => <tr key={event.id}><td>{event.action.replaceAll(".", " · ")}</td><td><span className="rw-pill">{event.outcome}</span></td><td>{new Date(event.timestamp).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</td></tr>)}</tbody></table></div> : <p className="rw-muted">{events ? "No recorded activity yet." : "The activity service is unavailable. No audit records have been substituted."}</p>}</section>
  </>;
}
