import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPartnerAccessStatus } from "@/components/rewards/PartnerAccessStatus";
import { PartnerInvitationAdmin } from "@/components/rewards/PartnerInvitationAdmin";
import { AdminAuditTrail, AdminBusinessOperations } from "@/components/rewards/AdminBusinessOperations";
import { RentEarningRulesAdmin } from "@/components/rewards/RentEarningRulesAdmin";
import Link from "next/link";
import { AlertTriangle, ArrowRight, BadgePoundSterling, BookOpenCheck, Building2, CircleCheck, CircleDollarSign, Clock3, Gift, ReceiptText, ShieldAlert } from "lucide-react";
import { rewardsAdminSections } from "@/lib/rewards/catalogue";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";

type Props = {
  params: Promise<{ section?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const key = (await params).section?.[0] ?? "overview";
  return { title: rewardsAdminSections[key as keyof typeof rewardsAdminSections]?.title ?? "Rewards" };
}

const modules = [
  ["partners", "Partners", "12", "3 awaiting review", Building2],
  ["offers", "Offers & journeys", "18", "14 published", Gift],
  ["ledger", "Points ledger", "84,250", "confirmed points", ReceiptText],
  ["redemptions", "Redemptions", "142", "97.9% completed", CircleCheck],
  ["rent", "Rent verification", "26", "8 need review", BadgePoundSterling],
  ["fraud", "Risk queue", "4", "1 high priority", ShieldAlert],
  ["economics", "Reward economics", "£421", "funded liability", CircleDollarSign],
  ["content", "Discovery content", "9", "collections live", BookOpenCheck],
] as const;

function Overview() {
  return <>
    <div className="flex flex-wrap items-start justify-between gap-5"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--brand-gold)]">Rewards operations · staging preview</p><h1 className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">Rewards command centre</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">One governed view of partner funding, rent awards, points liability and member redemptions.</p></div><span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">Live writes disabled</span></div>
    <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{modules.slice(0,4).map(([key,title,value,copy,Icon]) => <Link href={`/admin/rewards/${key}`} key={key} className="group rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"><div className="flex items-center justify-between"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--brand-navy)]/5 text-[var(--brand-navy)]"><Icon size={20} /></span><ArrowRight size={17} className="text-slate-300 transition group-hover:text-[var(--brand-navy)]" /></div><strong className="mt-5 block text-2xl">{value}</strong><span className="mt-1 block text-sm font-semibold">{title}</span><small className="mt-1 block text-xs text-[var(--brand-gray-admin)]">{copy}</small></Link>)}</div>
    <div className="mt-5 grid gap-5 lg:grid-cols-[1.25fr_.75fr]"><section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm"><div className="flex items-center justify-between"><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--brand-gold)]">Needs attention</p><h2 className="mt-1 text-xl font-bold">Operational queue</h2></div><Clock3 size={20} className="text-slate-400" /></div><div className="mt-5 divide-y divide-slate-100">{[["8 rent submissions", "Evidence review", "/admin/rewards/rent"],["3 partner applications", "Business approval", "/admin/rewards/partners"],["1 risk signal", "High priority", "/admin/rewards/fraud"]].map(([title,copy,href]) => <Link href={href} key={title} className="flex items-center justify-between gap-4 py-4 text-sm"><div><strong className="block">{title}</strong><span className="text-xs text-[var(--brand-gray-admin)]">{copy}</span></div><ArrowRight size={17} /></Link>)}</div></section><section className="rounded-[var(--radius-lg)] bg-[var(--brand-navy)] p-6 text-white shadow-sm"><p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--brand-gold)]">Liability health</p><strong className="mt-8 block text-4xl">72%</strong><p className="mt-2 text-sm text-white/65">of issued points are covered by active partner or Accqui campaign funds.</p><div className="mt-7 h-2 overflow-hidden rounded-full bg-white/10"><i className="block h-full w-[72%] rounded-full bg-[var(--brand-gold)]" /></div><Link href="/admin/rewards/economics" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-white">Open economics <ArrowRight size={16} /></Link></section></div>
  </>;
}

function SectionPage({ section }: { section: keyof typeof rewardsAdminSections }) {
  const info = rewardsAdminSections[section];
  const selectedModule = modules.find(([key]) => key === section);
  const Icon = selectedModule?.[4] ?? AlertTriangle;
  return <><Link href="/admin/rewards" className="text-sm font-medium text-[var(--brand-gray-admin)] hover:text-[var(--brand-navy)]">← Rewards overview</Link><div className="mt-6 flex flex-wrap items-start justify-between gap-5"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--brand-gold)]">Rewards operations</p><h1 className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">{info.title}</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">{info.description}</p></div><span className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--brand-navy)] text-white"><Icon size={23} /></span></div><div className="mt-8 grid gap-5 lg:grid-cols-[1.3fr_.7fr]"><section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm"><div className="flex items-center justify-between"><h2 className="text-lg font-bold">Staging readiness</h2><span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">Connection required</span></div><div className="mt-5 divide-y divide-slate-100">{[["Screen and responsive states", "Complete"],["Role boundary", section === "partners" ? "Admin review active" : "Specified"],["Rewards API transport", "Awaiting shared identity"],["Financial mutations", "Fail-closed"]].map(([label,state]) => <div className="flex items-center justify-between gap-4 py-4 text-sm" key={label}><span className="text-[var(--brand-gray-admin)]">{label}</span><strong>{state}</strong></div>)}</div></section><section className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-6 shadow-sm"><p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--brand-gold)]">Authority rule</p><h2 className="mt-3 text-xl font-bold">Server decides. UI explains.</h2><p className="mt-3 text-sm leading-6 text-[var(--brand-gray-admin)]">No balance, eligibility, funding, settlement or publication decision is trusted from the browser. Every mutation is authorised and audited at the API boundary.</p></section></div></>;
}

function OperationsDisabled() {
  return <section className="rounded-[var(--radius-lg)] border border-amber-200 bg-amber-50 p-6 text-amber-950" role="status"><p className="text-xs font-semibold uppercase tracking-[0.14em]">Rewards operations</p><h1 className="mt-2 text-3xl font-bold tracking-tight">Super Admin operations are switched off</h1><p className="mt-3 max-w-2xl text-sm leading-6">Business controls, offer publication, partner access, audit loading and rent earning-rule changes are unavailable in this environment. No operation has been attempted.</p></section>;
}

export default async function RewardsAdminPage({ params, searchParams }: Props) {
  const segments = (await params).section;
  const raw = segments?.[0] ?? "overview";
  if ((segments?.length ?? 0) > 1 || (raw !== "overview" && !Object.hasOwn(rewardsAdminSections, raw))) notFound();
  if (!isSuperAdminOperationsEnabled()) return <OperationsDisabled />;
  if (!(process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true")) {
    if (raw === "partners") {
      const query = await searchParams;
      const business = typeof query.business === "string" ? query.business : undefined;
      return <>
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--brand-gold)]">Rewards operations</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">Partner launches</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">
            Prepare a business privately, give its team access, then publish it only when its location and funded offer are ready.
          </p>
        </div>
        <Link className="inline-flex items-center gap-2 rounded-xl border border-[var(--brand-navy)]/15 bg-white px-4 py-2.5 text-sm font-semibold text-[var(--brand-navy)] shadow-sm" href="/rent-rewards">
          View public rewards <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
      <AdminBusinessOperations selectedBusinessId={business} saved={query.saved === "1"} error={query.error === "save"} />
      {business ? null : <PartnerInvitationAdmin />}
    </>;
    }
    if (raw === "economics") return <><h1 className="text-3xl font-bold tracking-tight">Reward economics</h1><p className="mt-2 text-sm text-[var(--brand-gray-admin)]">Control how verified rent earns points, within governed launch limits.</p><RentEarningRulesAdmin /></>;
    if (raw === "audit") return <><h1 className="text-3xl font-bold tracking-tight">Audit trail</h1><p className="mt-2 text-sm text-[var(--brand-gray-admin)]">Every governed Rewards operation, newest first. Entries cannot be edited.</p><AdminAuditTrail /></>;
    return <AdminPartnerAccessStatus title={raw === "overview" ? "Rewards command centre" : rewardsAdminSections[raw as keyof typeof rewardsAdminSections].title} />;
  }
  if (raw === "overview") return <Overview />;
  const section = raw in rewardsAdminSections ? raw as keyof typeof rewardsAdminSections : "audit";
  return <SectionPage section={section} />;
}
