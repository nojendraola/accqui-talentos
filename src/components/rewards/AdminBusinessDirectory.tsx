"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { ArrowRight, Building2, Search, SlidersHorizontal } from "lucide-react";
import type { AdminBusiness, AdminBusinessDetail } from "@/lib/rewards/web-admin-ops";

type BusinessFilter = "all" | "live" | "ready" | "needs-work" | "suspended" | "closed";
export function filterAdminBusinesses(businesses: AdminBusiness[], query: string, filter: BusinessFilter, category: string) {
  const terms = query.trim().toLocaleLowerCase("en-GB").split(/\s+/).filter(Boolean);
  return businesses.filter((business) => {
    const searchable = [business.name, business.category, business.description, business.id, ...business.tags].join(" ").toLocaleLowerCase("en-GB");
    const matchesStatus = filter === "all"
      || (filter === "live" && business.published)
      || (filter === "ready" && !business.published && business.ready)
      || (filter === "needs-work" && !business.published && !business.ready)
      || business.status === filter;
    return matchesStatus && (category === "all" || business.category === category) && terms.every((term) => searchable.includes(term));
  }).sort((a, b) => a.name.localeCompare(b.name, "en-GB") || a.id.localeCompare(b.id));
}

const control = "min-h-11 w-full rounded-xl border border-[#0f111e]/15 bg-white px-3 text-sm text-[#0f111e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#355cff]";
const pill = "inline-flex rounded-full bg-[#f8f6f0] px-3 py-1 text-xs font-semibold text-[#0f111e]";


export function AdminBusinessDirectory({ businesses, actions }: { businesses: AdminBusiness[]; actions: Record<string, ReactNode> }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BusinessFilter>("all");
  const [category, setCategory] = useState("all");
  const categories = [...new Set(businesses.map((business) => business.category))].sort();
  const filtered = filterAdminBusinesses(businesses, query, filter, category);
  const reset = () => { setQuery(""); setFilter("all"); setCategory("all"); };

  return <section className="rw-panel mt-6 p-5 sm:p-6" aria-labelledby="business-directory-title">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="rw-kicker">Business directory</p><h2 id="business-directory-title" className="mt-2 text-xl font-semibold">Find your next task</h2><p className="rw-muted mt-2 text-sm">Search names, categories, tags or business IDs.</p></div>
      <a href="#new-partner" className="rw-button">Add a business <ArrowRight size={16} aria-hidden /></a>
    </div>
    <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_200px_200px]">
      <label className="grid gap-2 text-xs font-semibold"><span className="flex items-center gap-2"><Search size={14} aria-hidden /> Search businesses</span><input className={control} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, tag or ID…" /></label>
      <label className="grid gap-2 text-xs font-semibold"><span className="flex items-center gap-2"><SlidersHorizontal size={14} aria-hidden /> Publication & status</span><select className={control} value={filter} onChange={(event) => setFilter(event.target.value as BusinessFilter)}><option value="all">All businesses</option><option value="live">Visible to renters</option><option value="ready">Ready to publish</option><option value="needs-work">Needs work</option><option value="suspended">Suspended</option><option value="closed">Closed</option></select></label>
      <label className="grid gap-2 text-xs font-semibold">Category<select className={control} value={category} onChange={(event) => setCategory(event.target.value)}><option value="all">All categories</option>{categories.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p role="status" aria-live="polite" className="rw-muted text-xs">{filtered.length} of {businesses.length} businesses shown{businesses.length === 100 ? " · first 100 returned by the service" : ""}</p>{query || filter !== "all" || category !== "all" ? <button type="button" className="min-h-11 text-sm font-semibold text-[#355cff] underline underline-offset-4" onClick={reset}>Clear filters</button> : null}</div>
    {businesses.length === 0 ? <div className="mt-5 rounded-2xl bg-[#f8f6f0] p-6"><Building2 size={24} aria-hidden className="text-[#355cff]" /><h3 className="mt-4 text-lg font-semibold">Your first business starts here</h3><p className="rw-muted mt-2 max-w-xl text-sm leading-6">Create a private business below, invite its team, then prepare its profile, location and funded offer for publication.</p><a className="rw-button mt-4" href="#new-partner">Create private business <ArrowRight size={16} aria-hidden /></a></div>
      : filtered.length === 0 ? <div className="mt-5 rounded-2xl bg-[#f8f6f0] p-6"><h3 className="font-semibold">No businesses match these filters</h3><p className="rw-muted mt-2 text-sm">Try a different name or category, or clear the filters.</p><button className="rw-button mt-4" type="button" onClick={reset}>Show all businesses</button></div>
        : <div className="mt-3 divide-y divide-[#0f111e]/10">{filtered.map((business) => <article key={business.id} className="grid gap-5 py-6 xl:grid-cols-[minmax(0,1fr)_220px]">
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="mr-2 break-words text-lg font-semibold"><Link href={`/admin/rewards/partners?business=${encodeURIComponent(business.id)}`} className="hover:text-[#355cff] hover:underline">{business.name}</Link></h3><span className={pill}>{business.category}</span><span className={pill}>{business.status}</span><span className={`${pill} ${business.published ? "!bg-[#355cff]/10 !text-[#355cff]" : ""}`}>{business.published ? "Visible to renters" : business.ready ? "Ready to publish" : "Private · needs work"}</span></div>
            {business.description ? <p className="rw-muted mt-3 max-w-2xl text-sm leading-6">{business.description}</p> : null}
            <dl className="mt-4 flex flex-wrap gap-x-7 gap-y-3 text-sm"><div><dt className="rw-muted text-xs">Visible locations</dt><dd className="mt-1 font-semibold">{business.visibleLocationCount} / {business.locationCount}</dd></div><div><dt className="rw-muted text-xs">Active offers</dt><dd className="mt-1 font-semibold">{business.activeOfferCount}</dd></div><div><dt className="rw-muted text-xs">Active journeys</dt><dd className="mt-1 font-semibold">{business.activeJourneyCount}</dd></div></dl>
            {business.readinessIssues.length ? <details className="mt-4 rounded-xl bg-[#f8f6f0] p-3"><summary className="cursor-pointer text-xs font-semibold">{business.readinessIssues.length} publication {business.readinessIssues.length === 1 ? "requirement" : "requirements"} to review</summary><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{business.readinessIssues.map((issue, index) => <li key={`${index}-${issue}`}>{issue}</li>)}</ul></details> : null}
            <p className="rw-muted mt-3 break-all text-xs">Business ID · {business.id}</p>
          </div><div className="grid content-start gap-3"><Link className="rw-button" href={`/admin/rewards/partners?business=${encodeURIComponent(business.id)}`}>Open business <ArrowRight size={16} aria-hidden /></Link>{actions[business.id]}</div>
        </article>)}</div>}
  </section>;
}

export type AdminOfferRow = { businessId: string; businessName: string; published: boolean; businessStatus: AdminBusiness["status"]; offer: AdminBusinessDetail["offers"][number] };
type OfferFilter = "all" | "draft" | "active" | "paused" | "expired" | "funding";
export function filterAdminOffers(rows: AdminOfferRow[], query: string, status: OfferFilter, businessId: string) {
  const terms = query.trim().toLocaleLowerCase("en-GB").split(/\s+/).filter(Boolean);
  return rows.filter((row) => (businessId === "all" || row.businessId === businessId)
    && (status === "all" || (status === "funding" ? !row.offer.fundingAttestationId : row.offer.status === status))
    && terms.every((term) => [row.businessName, row.offer.title, row.offer.description, row.offer.benefitSummary ?? "", row.offer.id].join(" ").toLocaleLowerCase("en-GB").includes(term)))
    .sort((a, b) => a.businessName.localeCompare(b.businessName, "en-GB") || a.offer.title.localeCompare(b.offer.title, "en-GB") || a.offer.id.localeCompare(b.offer.id));
}

export function AdminOfferDirectory({ rows, businesses }: { rows: AdminOfferRow[]; businesses: { id: string; name: string }[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<OfferFilter>("all");
  const [businessId, setBusinessId] = useState("all");
  const filtered = filterAdminOffers(rows, query, status, businessId);
  const reset = () => { setQuery(""); setStatus("all"); setBusinessId("all"); };
  return <section className="rw-panel mt-6 p-5 sm:p-6" aria-labelledby="offers-directory-title">
    <p className="rw-kicker">Offer library</p><h2 id="offers-directory-title" className="mt-2 text-xl font-semibold">Every offer, in one place</h2>
    <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_180px_220px]">
      <label className="grid gap-2 text-xs font-semibold">Search offers<input className={control} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Title, business or benefit…" /></label>
      <label className="grid gap-2 text-xs font-semibold">Offer status<select className={control} value={status} onChange={(event) => setStatus(event.target.value as OfferFilter)}><option value="all">All statuses</option>{["draft", "active", "paused", "expired"].map((value) => <option value={value} key={value}>{value.charAt(0).toUpperCase() + value.slice(1)}</option>)}<option value="funding">No funding reference</option></select></label>
      <label className="grid gap-2 text-xs font-semibold">Business<select className={control} value={businessId} onChange={(event) => setBusinessId(event.target.value)}><option value="all">All loaded businesses</option>{businesses.map((business) => <option key={business.id} value={business.id}>{business.name}</option>)}</select></label>
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="rw-muted text-xs" role="status" aria-live="polite">{filtered.length} of {rows.length} loaded offers shown</p>{query || status !== "all" || businessId !== "all" ? <button type="button" className="min-h-11 text-sm font-semibold text-[#355cff] underline underline-offset-4" onClick={reset}>Clear filters</button> : null}</div>
    {rows.length === 0 ? <div className="mt-5 rounded-2xl bg-[#f8f6f0] p-6"><h3 className="font-semibold">No offers in the loaded businesses</h3><p className="rw-muted mt-2 text-sm leading-6">Open a business below to create its first offer. Complete its dates, terms and redemption rules before activating it.</p></div>
      : filtered.length === 0 ? <div className="mt-5 rounded-2xl bg-[#f8f6f0] p-6"><h3 className="font-semibold">No offers match these filters</h3><button className="rw-button mt-4" type="button" onClick={reset}>Show all loaded offers</button></div>
        : <div className="mt-3 divide-y divide-[#0f111e]/10">{filtered.map(({ offer, businessId: id, businessName, published, businessStatus }) => <article key={`${id}-${offer.id}`} className="grid gap-4 py-6 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={pill}>{offer.status}</span><span className={pill}>{offer.type.replaceAll("_", " ")}</span><span className="rw-muted text-xs">{businessName} · {published ? "business visible" : "business private"} · {businessStatus}</span></div><h3 className="mt-3 break-words text-lg font-semibold">{offer.title}</h3>{offer.benefitSummary || offer.description ? <p className="rw-muted mt-2 text-sm leading-6">{offer.benefitSummary || offer.description}</p> : null}
            <dl className="mt-4 grid gap-4 sm:grid-cols-3"><div><dt className="rw-muted text-xs">Offer window</dt><dd className="mt-1 text-sm"><time dateTime={offer.validFrom}>{offer.validFrom}</time> → <time dateTime={offer.validTo}>{offer.validTo}</time></dd></div><div><dt className="rw-muted text-xs">Points cost</dt><dd className="mt-1 text-sm font-semibold">{offer.pointsCost === undefined ? "Not set" : `${offer.pointsCost.toLocaleString("en-GB")} points`}</dd></div><div><dt className="rw-muted text-xs">Funding reference</dt><dd className="mt-1 text-sm">{offer.fundingAttestationId ? "Recorded · service checks apply" : "Not set"}</dd></div></dl>
            <p className="rw-muted mt-3 text-xs">{offer.redemptionLimitPerMember} uses per member · {offer.voucherValidityMinutes} minute voucher{offer.maxRedemptions ? ` · ${offer.maxRedemptions.toLocaleString("en-GB")} total redemption limit` : ""}</p>
          </div><Link className="rw-button self-start" href={`/admin/rewards/partners?business=${encodeURIComponent(id)}#offer-${encodeURIComponent(offer.id)}`}>Edit offer <ArrowRight size={16} aria-hidden /></Link>
        </article>)}</div>}
    {businesses.length ? <div className="mt-6 border-t border-[#0f111e]/10 pt-5"><h3 className="text-sm font-semibold">Create an offer for a business</h3><div className="mt-3 flex flex-wrap gap-2">{businesses.map((business) => <Link className="rw-button" key={business.id} href={`/admin/rewards/partners?business=${encodeURIComponent(business.id)}#new-offer`}>{business.name} <ArrowRight size={14} aria-hidden /></Link>)}</div></div> : null}
  </section>;
}

// Native disclosure remains usable before hydration; editor links open their target.
export function AdminEditorDisclosure({ id, summary, children, initialOpen = false }: { id: string; summary: ReactNode; children: ReactNode; initialOpen?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const revealTarget = () => { if (window.location.hash === `#${id}` && ref.current) ref.current.open = true; };
    revealTarget();
    window.addEventListener("hashchange", revealTarget);
    return () => window.removeEventListener("hashchange", revealTarget);
  }, [id]);
  return <details id={id} ref={ref} open={initialOpen} className="scroll-mt-6 rounded-xl border border-[#0f111e]/10 bg-white p-4"><summary className="cursor-pointer text-sm font-semibold">{summary}</summary>{children}</details>;
}

export function AdminSaveButton({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return <button type="submit" className="rw-button justify-self-start disabled:cursor-wait disabled:opacity-60" disabled={pending}>{pending ? "Saving…" : children}</button>;
}

export function AdminOpeningHoursFields({ hours = [] }: { hours?: AdminBusinessDetail["locations"][number]["openingHours"] }) {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const [counts, setCounts] = useState(() => names.map((_, day) => Math.max(2, hours.filter((period) => period.day === day).length + 1)));
  return <fieldset className="rounded-xl border border-[#0f111e]/10 p-4"><legend className="px-2 text-sm font-semibold">Opening hours</legend>
    <p className="rw-muted mb-4 text-xs">Enter both times for each opening period. Leave both blank to remove a period or mark a day closed; at least one open day is required. Split-day and overnight periods are preserved.</p>
    <div className="grid gap-4">{names.map((name, day) => {
      const periods = hours.filter((period) => period.day === day);
      return <fieldset key={name} className="min-w-0"><legend className="mb-2 text-xs font-semibold">{name}</legend>
        <div className="grid gap-2">{Array.from({ length: counts[day] }, (_, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_18px_minmax(0,1fr)] items-center gap-2 text-xs">
          <input aria-label={`${name} opening time, period ${index + 1}`} name={"opens-" + day} type="time" defaultValue={periods[index]?.opens} /><span>to</span><input aria-label={`${name} closing time, period ${index + 1}`} name={"closes-" + day} type="time" defaultValue={periods[index]?.closes} />
        </div>)}</div>
        <button type="button" className="mt-2 min-h-11 text-xs font-semibold text-[#355cff] underline" onClick={() => setCounts((previous) => previous.map((count, index) => index === day ? count + 1 : count))}>Add {name} opening period</button>
      </fieldset>;
    })}</div>
  </fieldset>;
}

export function AdminOfferBenefitFields({ offer }: { offer?: AdminBusinessDetail["offers"][number] }) {
  const [type, setType] = useState(offer?.type ?? "discount");
  return <>
    <label>Offer type<select name="type" value={type} onChange={(event) => setType(event.target.value as typeof type)}><option value="discount">Percentage discount</option><option value="points_bonus">Points bonus</option><option value="cashback">Cashback</option><option value="gift">Gift or free item</option></select><small className="rw-muted">Confirm the agreed benefit for this type.</small></label>
    {type === "discount" ? <label>Discount %<input name="discountPercent" type="number" required min="1" max="100" defaultValue={offer?.discountPercent} /></label> : null}
    {type === "points_bonus" ? <label>Bonus points<input name="pointsBonus" type="number" required min="1" max="1000000" defaultValue={offer?.pointsBonus} /></label> : null}
    {type === "cashback" ? <label>Cashback (pence)<input name="cashbackPence" type="number" min="1" max="1000000" defaultValue={offer?.cashbackPence} /></label> : null}
    {type === "gift" ? <p className="rw-muted self-center text-xs">Describe the gift or free item and its restrictions in the customer description and terms.</p> : null}
  </>;
}
