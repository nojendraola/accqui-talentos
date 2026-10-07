import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { z } from "zod";
import { notFound, redirect } from "next/navigation";
import { PartnerAccessStatus } from "@/components/rewards/PartnerAccessStatus";
import { PartnerCodeValidator } from "@/components/rewards/PartnerCodeValidator";
import { PartnerDealAssistant } from "@/components/rewards/PartnerDealAssistant";
import { PartnerCommandForm } from "@/components/rewards/PartnerCommandForm";
import { PartnerOpeningHoursEditor } from "@/components/rewards/PartnerOpeningHoursEditor";
import { ClubPartnerActivity } from "@/components/rewards/ClubPartnerActivity";
import { isDealAssistantEnabled } from "@/lib/rewards/deal-assistant";
import { getOwnPartnerAccess } from "@/lib/rewards/partner-access";
import { getPartnerAnalytics, getPartnerRedemptions, getPartnerWorkspace, isPartnerRedemptionEnabled, PartnerWorkspaceError, type PartnerAnalytics, type PartnerRedemptionReceipt, type PartnerWorkspace } from "@/lib/rewards/partner-workspace";
import { savePartnerOffer, setPartnerOfferStatus, updatePartnerLocation, updatePartnerProfile } from "../actions";
import { partnerPortalHref, partnerSignInHref } from "../navigation";

type Query = { partner?: string | string[]; saved?: string | string[]; error?: string | string[] };
type Props = { params: Promise<{ section?: string[] }>; searchParams: Promise<Query> };
const sections = {
  overview: ["Partner dashboard", "Your live business profile, locations and offers in one place."],
  business: ["Business profile", "Keep the details customers see in discovery accurate and useful."],
  offers: ["Offers", "Create, update, publish or pause your Accqui member offers."],
  locations: ["Locations", "Update the branches Accqui created for your business."],
  validate: ["Validate reward", "Confirm a member reward without a point-of-sale integration."],
  support: ["Partner support", "Get help with access, locations and offers."],
} as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const key = (await params).section?.[0] ?? "overview";
  return { title: sections[key as keyof typeof sections]?.[0] ?? "Partner portal" };
}

function Notice({ query }: { query: Query }) {
  if (query.saved === "1") return <p className="portal-notice portal-notice--success" role="status">Saved successfully. Discovery will use the updated information.</p>;
  if (query.error === "save") return <p className="portal-notice portal-notice--error" role="alert">We couldn’t save that change. Check the fields and try again.</p>;
  return null;
}

function PartnerPicker({ rows, selected, section }: { rows: { id: string; partner_id: string }[]; selected: string; section: string }) {
  if (rows.length === 0 || (rows.length < 2 && selected)) return null;
  return <nav className="partner-picker" aria-label="Select business">{rows.map((row, index) =>
    <Link key={row.id} aria-current={row.partner_id === selected ? "page" : undefined} href={`/partners/portal/${section === "overview" ? "" : section}?partner=${row.partner_id}`}>Business {index + 1}</Link>)}</nav>;
}

function Insights({ analytics }: { analytics: PartnerAnalytics | null }) {
  if (!analytics) return <section className="partner-panel"><span className="portal-kicker">Last 30 days</span><h2>Customer activity</h2><p role="status">Activity figures are unavailable right now. No numbers have been estimated.</p></section>;
  const cards: [string, number, string][] = [
    ["Profile views", analytics.profileViews, "Times renters opened your page"],
    ["Offer views", analytics.offerViews, "Times renters checked an offer"],
    ["Reservations", analytics.reservations, "Vouchers renters reserved"],
    ["Redemptions", analytics.redemptions, "Vouchers used at your business"],
  ];
  const peak = Math.max(1, ...analytics.daily.map((day) => day.profileViews + day.offerViews));
  return <section className="partner-panel" aria-labelledby="partner-insights-title"><span className="portal-kicker">Last {analytics.days} days</span><h2 id="partner-insights-title">Customer activity</h2><div className="partner-metrics">{cards.map(([label, value, hint]) => <article key={label}><span>{label}</span><strong>{value.toLocaleString("en-GB")}</strong><small>{hint}</small></article>)}</div><div className="partner-sparkline" role="img" aria-label={`Daily views from ${analytics.from} to ${analytics.to}; highest day ${peak.toLocaleString("en-GB")} views.`}>{analytics.daily.map((day) => <i key={day.day} style={{ height: `${Math.max(4, Math.round(((day.profileViews + day.offerViews) / peak) * 100))}%` }} title={`${day.day}: ${day.profileViews + day.offerViews} views`} />)}</div><p className="partner-note">Counts are totals only. Accqui never shows you who viewed your business.</p></section>;
}

function Overview({ data, analytics }: { data: PartnerWorkspace; analytics: PartnerAnalytics | null }) {
  return <><Insights analytics={analytics} /><div className="partner-metrics"><article><span>Published</span><strong>{data.published ? "Yes" : "No"}</strong><small>Customer discovery</small></article><article><span>Live offers</span><strong>{data.activeOfferCount}</strong><small>{data.offers.length} total offers</small></article><article><span>Visible locations</span><strong>{data.visibleLocationCount}</strong><small>{data.locationCount} total branches</small></article><article><span>Profile version</span><strong>{data.version}</strong><small>Audited updates</small></article></div><div className="partner-panel-grid"><section className="partner-panel"><span className="portal-kicker">Business</span><h2>{data.name}</h2><p>{data.description || "Add a customer-facing description to complete your profile."}</p><div className="partner-panel-list"><div><span>Category</span><strong>{data.category}</strong></div><div><span>Status</span><strong>{data.status}</strong></div><div><span>Readiness</span><strong>{data.ready ? "Ready" : "Needs attention"}</strong></div></div><Link className="portal-secondary" href={`/partners/portal/business?partner=${data.id}`}>Edit business profile</Link></section><section className="partner-panel"><span className="portal-kicker">Launch checklist</span><h2>{data.ready ? "Ready for discovery" : "Finish these details"}</h2>{data.readinessIssues.length ? <ul className="portal-checklist">{data.readinessIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : <p>Your business has the core details needed for customer discovery.</p>}</section></div></>;
}

function BusinessForm({ data }: { data: PartnerWorkspace }) {
  return <PartnerCommandForm action={updatePartnerProfile} idempotencyKey={randomUUID()} className="partner-form partner-panel" submitLabel="Save business profile"><input type="hidden" name="partnerId" value={data.id} /><div className="partner-form-grid"><label>Display name<input name="displayName" required maxLength={200} defaultValue={data.name} /></label><label>Category<input name="category" required maxLength={120} defaultValue={data.category} /></label><label className="partner-form-wide">Customer description<textarea name="description" required minLength={20} maxLength={1000} rows={5} defaultValue={data.description} /></label><label className="partner-form-wide">Discovery tags<input name="tags" required maxLength={900} defaultValue={data.tags.join(", ")} /><small>Comma-separated, for example coffee, brunch, student-friendly.</small></label><label>Brand colour<input name="brandTint" required pattern="#[0-9A-Fa-f]{6}" defaultValue={data.brandTint} /></label></div></PartnerCommandForm>;
}

function OfferFields({ offer }: { offer?: PartnerWorkspace["offers"][number] }) {
  return <div className="partner-form-grid"><label>Offer title<input name="title" required maxLength={200} defaultValue={offer?.title} /></label><label>Offer type<select name="type" defaultValue={offer?.type ?? "discount"}><option value="discount">Percentage discount</option><option value="points_bonus">Points bonus</option><option value="cashback">Cashback</option><option value="gift">Gift or free item</option></select></label><label className="partner-form-wide">Description<textarea name="description" maxLength={2000} rows={3} defaultValue={offer?.description} /></label><label>Discount %<input name="discountPercent" type="number" min="1" max="100" defaultValue={offer?.discountPercent} /></label><label>Bonus points<input name="pointsBonus" type="number" min="1" defaultValue={offer?.pointsBonus} /></label><label>Cashback (pence)<input name="cashbackPence" type="number" min="1" defaultValue={offer?.cashbackPence} /></label><label>Points cost<input name="pointsCost" type="number" min="1" defaultValue={offer?.pointsCost} /></label><label>Valid from<input name="validFrom" type="date" required defaultValue={offer?.validFrom} /></label><label>Valid to<input name="validTo" type="date" required defaultValue={offer?.validTo} /></label><label>Maximum redemptions<input name="maxRedemptions" type="number" min="1" defaultValue={offer?.maxRedemptions} /></label><label>Uses per member<input name="redemptionLimitPerMember" type="number" min="1" max="100" defaultValue={offer?.redemptionLimitPerMember ?? 1} /></label><label>Voucher minutes<input name="voucherValidityMinutes" type="number" min="2" max="60" defaultValue={offer?.voucherValidityMinutes ?? 10} /></label><label className="partner-form-wide">Terms and restrictions<textarea name="terms" maxLength={4000} rows={4} defaultValue={offer?.terms} /></label></div>;
}

function Offers({ data }: { data: PartnerWorkspace }) {
  return <div className="partner-stack">{isDealAssistantEnabled() ? <PartnerDealAssistant partnerId={data.id} /> : null}<details className="partner-panel" open={data.offers.length === 0}><summary>Create a new offer manually</summary><PartnerCommandForm action={savePartnerOffer} idempotencyKey={randomUUID()} className="partner-form" submitLabel="Create draft offer"><input type="hidden" name="partnerId" value={data.id} /><OfferFields /></PartnerCommandForm></details>{data.offers.map((offer) => <details className="partner-panel" key={offer.id}><summary><span>{offer.title}</span><b className={`portal-status portal-status--${offer.status}`}>{offer.status}</b></summary><PartnerCommandForm action={savePartnerOffer} idempotencyKey={randomUUID()} className="partner-form" submitLabel="Save offer"><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="offerId" value={offer.id} /><OfferFields offer={offer} /></PartnerCommandForm><p className={offer.fundingAttestationId ? "partner-funding partner-funding--ok" : "partner-funding"}>{offer.fundingAttestationId ? "Funding confirmed: Accqui has recorded who pays for this offer." : "Awaiting funding confirmation. Accqui must record who pays for this offer before it can go live—contact your Accqui partner manager."}</p>{offer.status === "active" || offer.fundingAttestationId ? <PartnerCommandForm action={setPartnerOfferStatus} idempotencyKey={randomUUID()} className="partner-inline-form" submitLabel={offer.status === "active" ? "Pause offer" : "Publish offer"}><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="offerId" value={offer.id} /><input type="hidden" name="offerAction" value={offer.status === "active" ? "pause" : "publish"} /></PartnerCommandForm> : <button type="button" className="portal-secondary" disabled>Publish offer</button>}</details>)}</div>;
}

function Locations({ data }: { data: PartnerWorkspace }) {
  return <div className="partner-stack">{data.locations.length === 0 ? <section className="partner-panel"><h2>No locations yet</h2><p>Accqui creates the first verified branch for each partner. Contact us to add one.</p></section> : data.locations.map((location) => <PartnerCommandForm action={updatePartnerLocation} idempotencyKey={randomUUID()} className="partner-form partner-panel" submitLabel="Save location" key={location.id}><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="locationId" value={location.id} /><div className="partner-form-grid"><label>Location name<input name="name" required defaultValue={location.name} /></label><label>Postcode<input name="postcode" required defaultValue={location.postcode} /></label><label className="partner-form-wide">Address<input name="address" required defaultValue={location.address} /></label><label>Latitude<input name="latitude" type="number" step="any" required defaultValue={location.latitude} /></label><label>Longitude<input name="longitude" type="number" step="any" required defaultValue={location.longitude} /></label></div><PartnerOpeningHoursEditor hours={location.openingHours} /><div className="partner-checks"><label><input name="visible" type="checkbox" defaultChecked={location.visible} /> Show in discovery</label><label><input name="primary" type="checkbox" defaultChecked={location.primary} /> Primary location</label></div></PartnerCommandForm>)}</div>;
}

function ValidationHistory({ items }: { items: readonly PartnerRedemptionReceipt[] | null }) {
  if (items === null) return <section className="partner-panel"><h2>Recent validations</h2><p role="status">Redemption history is unavailable. No empty history or acceptance has been inferred.</p></section>;
  if (items.length === 0) return <section className="partner-panel"><h2>Recent validations</h2><p>No redeemed rewards were returned.</p></section>;
  return <section className="partner-panel"><span className="portal-kicker">Recent validations</span><h2>Redeemed rewards</h2><div className="partner-panel-list">{items.slice(0, 12).map((item) => <div key={item.id}><span>{item.offerTitle} · Member {item.memberRef}</span><strong>{item.pointsCost.toLocaleString()} pts</strong></div>)}</div></section>;
}

function WorkspaceUnavailable({ title, section, partner, status }: { title: string; section: string; partner?: string; status?: number }) {
  const [heading, copy] = status === 403 || status === 401
    ? ["We couldn’t confirm your business access", "Your login is linked to a business, but the Rewards service didn’t confirm it just now. If your access was recently changed, contact the Accqui partner team."]
    : status === 503
      ? ["Business tools are unavailable", "The service is temporarily unavailable. Try reading your workspace again in a moment."]
      : ["We couldn’t load your business", "The Rewards service didn’t respond. Nothing has been changed—try again in a moment."];
  return <><span className="portal-kicker">Partner workspace</span><h1>{title}</h1><section className="partner-panel" role="alert"><h2>{heading}</h2><p>{copy}</p><div className="mt-4 flex flex-wrap gap-3"><Link className="portal-secondary" href={partnerPortalHref(`/partners/portal${section === "overview" ? "" : `/${section}`}`, partner)}>Try again</Link><Link className="portal-secondary" href="mailto:partners@accqui.com?subject=Partner%20portal%20access">Contact partner support</Link></div></section></>;
}

export default async function PartnerPortalPage({ params, searchParams }: Props) {
  const segments = (await params).section;
  const section = (segments?.[0] ?? "overview") as keyof typeof sections;
  if ((segments?.length ?? 0) > 1 || !Object.hasOwn(sections, section)) notFound();
  const query = await searchParams;
  const access = await getOwnPartnerAccess();
  if (access.state === "unauthenticated") redirect(partnerSignInHref(`/partners/portal${section === "overview" ? "" : `/${section}`}`, query.partner));
  if (access.state !== "ready") return <PartnerAccessStatus title={sections[section][0]} />;
  const active = access.assignments.filter((row) => row.status === "active");
  if (query.partner !== undefined && (!z.uuid().safeParse(query.partner).success || !active.some(row => row.partner_id === query.partner))) {
    return <><h1>{sections[section][0]}</h1><section className="partner-panel" role="alert"><h2>Business access could not be confirmed</h2><p>Choose a business with active access. The requested business has not been replaced.</p><PartnerPicker rows={active} selected="" section={section} /></section></>;
  }
  const selected = query.partner === undefined ? active[0]?.partner_id : query.partner as string;
  if (!selected) return <PartnerAccessStatus title={sections[section][0]} />;
  let data: PartnerWorkspace;
  try { data = await getPartnerWorkspace(selected); } catch (error) {
    if (error instanceof PartnerWorkspaceError && error.status === 401) redirect(partnerSignInHref(`/partners/portal${section === "overview" ? "" : `/${section}`}`, selected));
    return <WorkspaceUnavailable title={sections[section][0]} section={section} partner={selected} status={error instanceof PartnerWorkspaceError ? error.status : undefined} />;
  }
  const redemptionEnabled = isPartnerRedemptionEnabled();
  const analytics = section === "overview" ? await getPartnerAnalytics(selected).catch(() => null) : null;
  const redemptionHistory = section === "validate" && redemptionEnabled ? await getPartnerRedemptions(selected).catch(() => null) : [];
  const [title, copy] = sections[section];
  return <>
    <span className="portal-kicker">Partner workspace · Live business data</span><h1>{title}</h1><p className="partner-portal__lede">{copy}</p>
    <PartnerPicker rows={active} selected={selected} section={section} /><Notice query={query} />
    {section === "overview" ? <Overview data={data} analytics={analytics} />
      : section === "business" ? <BusinessForm key={selected} data={data} />
        : section === "offers" ? <Offers key={selected} data={data} />
          : section === "locations" ? <Locations key={selected} data={data} />
            : section === "validate" ? <>
              <PartnerCodeValidator key={selected} partnerId={selected} locations={data.locations} enabled={redemptionEnabled} idempotencyKey={randomUUID()} />
              {redemptionEnabled ? <ValidationHistory items={redemptionHistory} /> : null}
            </> : <section className="partner-panel"><h2>Need help?</h2><p>Email the Accqui partner team for access, location or offer support. Include your business name, not customer information.</p><Link className="portal-secondary" href="mailto:partners@accqui.com?subject=Partner%20portal%20support">Email partner support</Link></section>}
    {section === "overview" || section === "validate" ? <ClubPartnerActivity partnerId={selected} canConfirm={active.some((row) => row.partner_id === selected && ["owner", "manager", "staff"].includes(row.role))} /> : null}
  </>;
}
