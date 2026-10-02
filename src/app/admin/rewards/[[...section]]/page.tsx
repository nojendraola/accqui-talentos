import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowUpRight, Building2, ShieldCheck } from "lucide-react";
import { AdminAuditTrail, AdminBusinessOperations } from "@/components/rewards/AdminBusinessOperations";
import { AdminOffersWorkspace } from "@/components/rewards/AdminOffersWorkspace";
import { AdminEventsWorkspace } from "@/components/rewards/AdminEventsWorkspace";
import { AdminMessagingWorkspace } from "@/components/rewards/AdminMessagingWorkspace";
import { AdminClubWorkspace } from "@/components/rewards/AdminClubWorkspace";
import { PartnerInvitationAdmin } from "@/components/rewards/PartnerInvitationAdmin";
import { RentEarningRulesAdmin } from "@/components/rewards/RentEarningRulesAdmin";
import { WorkspaceOverview } from "@/components/rewards/admin/WorkspaceOverview";
import { WorkspaceRecords } from "@/components/rewards/admin/WorkspaceRecords";
import { REWARDS_WORKSPACE_NAV } from "@/lib/rewards/admin-workspace-nav";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";

type Props = { params: Promise<{ section?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const aliases: Record<string, string> = { overview: "", content: "offers", fraud: "audit" };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const section = (await params).section?.[0];
  const destination = section ? `/admin/rewards/${section}` : "/admin/rewards";
  return { title: REWARDS_WORKSPACE_NAV.find((item) => item.href === destination)?.label ?? "Rewards workspace" };
}

function Heading({ kicker, title, children, action }: { kicker: string; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return <div className="rw-page-heading"><div><p className="rw-kicker">{kicker}</p><h1 className="rw-page-title">{title}</h1><p className="rw-muted">{children}</p></div>{action}</div>;
}

export default async function RewardsAdminPage({ params, searchParams }: Props) {
  const segments = (await params).section;
  const raw = segments?.[0] ?? "";
  if ((segments?.length ?? 0) > 1) notFound();
  if (Object.hasOwn(aliases, raw)) redirect(`/admin/rewards${aliases[raw] ? `/${aliases[raw]}` : ""}`);
  if (!REWARDS_WORKSPACE_NAV.some((item) => item.href === `/admin/rewards${raw ? `/${raw}` : ""}`)) notFound();
  if (!isSuperAdminOperationsEnabled()) return <section className="rw-panel"><p className="rw-kicker">Protected workspace</p><h1 className="rw-page-title">Super Admin operations are switched off</h1><p className="rw-muted">This environment is not enabled for Rewards administration. No readers or actions have been attempted.</p></section>;
  const query = await searchParams;
  const business = typeof query.business === "string" ? query.business : undefined;
  if (!raw) return <WorkspaceOverview />;
  if (raw === "partners") return <>
    <Heading kicker="Local business operations" title="Good businesses. Great connections." action={<Link href="/rent-rewards" className="rw-button rw-button-secondary">View public catalogue <ArrowUpRight size={15} aria-hidden /></Link>}>Create a private business, organise its offers and give its team access. Publish only when the readiness checks pass.</Heading>
    <AdminBusinessOperations selectedBusinessId={business} saved={query.saved === "1"} error={query.error === "save"} />
    {!business && <div id="business-access" style={{ scrollMarginTop: 24, marginTop: 24 }}><PartnerInvitationAdmin /></div>}
  </>;
  if (raw === "offers") return <AdminOffersWorkspace selectedBusinessId={business} />;
  if (raw === "club") return <AdminClubWorkspace searchParams={query} />;
  if (raw === "members" || raw === "rent" || raw === "ledger" || raw === "redemptions") return <WorkspaceRecords resource={raw} searchParams={query} />;
  if (raw === "events") return <><Heading kicker="Events operations" title="Bring people together.">Manage events and tickets through the existing separately authorised Events workspace.</Heading><AdminEventsWorkspace /></>;
  if (raw === "messages") return <><Heading kicker="Delivery & support" title="Keep everyone in the loop.">GCP email queue visibility and support routes, without sending duplicate messages.</Heading><AdminMessagingWorkspace /></>;
  if (raw === "audit") return <><Heading kicker="Accountability, built in" title="Every change. One clear trail.">Governed operations, newest first. Audit history cannot be edited.</Heading><AdminAuditTrail /></>;
  return <>
    <Heading kicker="Super Admin controls" title="Your rules. Clearly governed.">Inspect the current earning parameters and change future rules through the existing audited service.</Heading>
    <div className="rw-notice"><ShieldCheck size={16} className="inline mr-2" aria-hidden />Changing an earning parameter does not enable point spending, fund rewards or override the active pilot policy. Environment and financial authority remain server-controlled.</div>
    <RentEarningRulesAdmin />
    <section className="rw-panel" style={{ marginTop: 24 }}><div className="rw-panel-heading"><h2>Business access</h2><Building2 size={19} aria-hidden /></div><p className="rw-muted">Create and revoke access through the business provisioning workflow. A display label or Google sign-in alone never grants Super Admin permissions.</p><Link href="/admin/rewards/partners#business-access" className="rw-button rw-button-secondary" style={{ marginTop: 18 }}>Manage business access <ArrowUpRight size={15} aria-hidden /></Link></section>
  </>;
}
