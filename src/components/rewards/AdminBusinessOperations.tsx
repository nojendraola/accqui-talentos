import "server-only";

import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ArrowRight, MapPin, Gift, Building2 } from "lucide-react";
import { AdminCommandButton } from "@/components/rewards/AdminCommandButton";
import { AdminBusinessDirectory, AdminEditorDisclosure, AdminSaveButton, AdminOfferBenefitFields } from "@/components/rewards/AdminBusinessDirectory";
import { saveAdminLocation, saveAdminOffer, updateAdminBusinessProfile } from "@/app/admin/rewards/operations-actions";
import { getAdminBusiness, listAdminAudit, listAdminBusinesses, type AdminBusiness, type AdminBusinessDetail } from "@/lib/rewards/web-admin-ops";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";

async function adminToken(): Promise<string | null> {
  try {
    await requireRewardsSuperAdmin();
    return await rewardsApiBearerCredential();
  } catch { return null; }
}

function Notice({ state }: { state: "forbidden" | "disabled" | "unavailable" | "no-session" }) {
  const copy = {
    forbidden: "Business operations need super-admin access plus an active Rewards operations membership for this login.",
    disabled: "Web business operations are switched off in this environment.",
    unavailable: "We couldn’t load businesses from the Rewards service. Refresh to try again.",
    "no-session": "A current super-admin session is required.",
  }[state];
  return <div role="status" className="rw-panel mt-5 p-5"><h2 className="font-semibold">Businesses could not be loaded</h2><p className="rw-muted mt-2 text-sm">{copy}</p></div>;
}

function SaveNotice({ saved, error }: { saved?: boolean; error?: boolean }) {
  if (error) return <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">The save was not confirmed. Check the fields and refresh the business before retrying.</p>;
  if (saved) return <p role="status" className="mt-4 rounded-xl border border-[#355cff]/20 bg-[#355cff]/5 p-4 text-sm text-[#0f111e]">Saved in the catalogue workspace and recorded in the audit trail.</p>;
  return null;
}

function BusinessCommands({ business }: { business: AdminBusiness }) {
  return <div className="grid gap-2">
    {business.published
      ? <AdminCommandButton type="catalogue.partner.hide" resourceId={business.id} label="Hide from renters" needsReason idempotencyKey={randomUUID()} />
      : <AdminCommandButton type="catalogue.partner.publish" resourceId={business.id} label="Publish to renters" needsReason={false} disabled={!business.ready} idempotencyKey={randomUUID()} />}
    {business.status === "active"
      ? <AdminCommandButton type="partner.suspend" resourceId={business.id} label="Suspend business" needsReason tone="danger" idempotencyKey={randomUUID()} />
      : business.status === "suspended" ? <AdminCommandButton type="partner.reinstate" resourceId={business.id} label="Reinstate business" needsReason idempotencyKey={randomUUID()} /> : null}
  </div>;
}

function FormIdentity({ partnerId, resource, resourceId }: { partnerId: string; resource?: "offerId" | "locationId"; resourceId?: string }) {
  return <><input type="hidden" name="partnerId" value={partnerId} /><input type="hidden" name="idempotencyKey" value={randomUUID()} />{resource && resourceId ? <input type="hidden" name={resource} value={resourceId} /> : null}</>;
}

const adminFormClass = "mt-5 grid gap-5 [&_label]:grid [&_label]:gap-2 [&_label]:text-xs [&_label]:font-semibold [&_input:not([type=hidden]):not([type=checkbox])]:min-h-11 [&_input:not([type=hidden]):not([type=checkbox])]:w-full [&_input:not([type=hidden]):not([type=checkbox])]:rounded-xl [&_input:not([type=hidden]):not([type=checkbox])]:border [&_input:not([type=hidden]):not([type=checkbox])]:border-[#0f111e]/15 [&_input:not([type=hidden]):not([type=checkbox])]:bg-white [&_input:not([type=hidden]):not([type=checkbox])]:px-3 [&_input]:font-normal [&_select]:min-h-11 [&_select]:w-full [&_select]:rounded-xl [&_select]:border [&_select]:border-[#0f111e]/15 [&_select]:bg-white [&_select]:px-3 [&_select]:font-normal [&_textarea]:w-full [&_textarea]:rounded-xl [&_textarea]:border [&_textarea]:border-[#0f111e]/15 [&_textarea]:bg-white [&_textarea]:p-3 [&_textarea]:font-normal [&_small]:font-normal [&_fieldset]:min-w-0";
const adminFieldGrid = "grid gap-4 sm:grid-cols-2";
const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function LocationFields({ location }: { location?: AdminBusinessDetail["locations"][number] }) {
  return <>
    <div className={adminFieldGrid}>
      <label>Location name<input name="name" required maxLength={200} defaultValue={location?.name} /></label>
      <label>Postcode<input name="postcode" required minLength={2} maxLength={12} defaultValue={location?.postcode} /></label>
      <label className="sm:col-span-2">Customer address<input name="address" required maxLength={500} defaultValue={location?.address} /></label>
      <label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required defaultValue={location?.latitude} /></label>
      <label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required defaultValue={location?.longitude} /></label>
    </div>
    <fieldset className="rounded-xl border border-[#0f111e]/10 p-4"><legend className="px-2 text-sm font-semibold">Opening hours</legend><p className="rw-muted mb-4 text-xs">Enter both times for each open day. Leave both blank for closed days; at least one open day is required.</p>
      <div className="grid gap-3">{dayNames.map((name, day) => { const hours = location?.openingHours.find((item) => item.day === day); return <div key={name} className="grid grid-cols-[32px_minmax(0,1fr)_18px_minmax(0,1fr)] items-center gap-2 text-xs"><span className="font-semibold">{name}</span><input aria-label={name + " opening time"} name={"opens-" + day} type="time" defaultValue={hours?.opens} /><span>to</span><input aria-label={name + " closing time"} name={"closes-" + day} type="time" defaultValue={hours?.closes} /></div>; })}</div>
    </fieldset>
    <div className="flex flex-wrap gap-5"><label className="!flex !items-center"><input name="visible" type="checkbox" defaultChecked={location?.visible ?? true} /> Show in discovery</label><label className="!flex !items-center"><input name="primary" type="checkbox" defaultChecked={location?.primary ?? false} /> Primary location</label></div>
  </>;
}

function OfferFields({ offer }: { offer?: AdminBusinessDetail["offers"][number] }) {
  return <>
    <fieldset className="grid gap-4"><legend className="mb-3 text-sm font-semibold">Customer offer</legend><div className={adminFieldGrid}>
      <label>Offer title<input name="title" required maxLength={200} defaultValue={offer?.title} /></label>
      <label>Status<select name="status" defaultValue={offer?.status === "expired" ? "paused" : offer?.status ?? "draft"}><option value="draft">Draft</option><option value="active">Active</option><option value="paused">Paused</option></select>{offer?.status === "expired" ? <small className="rw-muted">Expired offers save as paused. Review the dates before activating.</small> : null}</label>
      <label className="sm:col-span-2">Customer description<textarea name="description" maxLength={2000} rows={3} defaultValue={offer?.description} /></label>
      <AdminOfferBenefitFields offer={offer} />
      <label>Valid from<input name="validFrom" type="date" required defaultValue={offer?.validFrom} /></label>
      <label>Valid to<input name="validTo" type="date" required defaultValue={offer?.validTo} /></label>
      <label className="sm:col-span-2">Terms and restrictions<textarea name="terms" maxLength={4000} rows={4} defaultValue={offer?.terms} /></label>
    </div></fieldset>
    <fieldset className="border-t border-[#0f111e]/10 pt-5"><legend className="mb-3 text-sm font-semibold">Redemption rules</legend><div className={adminFieldGrid}>
      <label>Points price<input name="pointsCost" type="number" min="1" max="1000000" defaultValue={offer?.pointsCost} /></label>
      <label>Maximum total redemptions<input name="maxRedemptions" type="number" min="1" max="10000000" defaultValue={offer?.maxRedemptions} /></label>
      <label>Uses per member<input name="redemptionLimitPerMember" type="number" min="1" max="100" defaultValue={offer?.redemptionLimitPerMember ?? 1} /></label>
      <label>Voucher validity (minutes)<input name="voucherValidityMinutes" type="number" min="2" max="60" defaultValue={offer?.voucherValidityMinutes ?? 10} /></label>
    </div></fieldset>
    <fieldset className="border-t border-[#0f111e]/10 pt-5"><legend className="mb-3 text-sm font-semibold">Benefit & funding</legend><div className={adminFieldGrid}>
      <label className="sm:col-span-2">Short benefit summary<input name="benefitSummary" maxLength={280} defaultValue={offer?.benefitSummary} /></label>
      <label>Benefit value (pence)<input name="benefitValuePence" type="number" min="1" max="100000" defaultValue={offer?.benefitValuePence} /></label>
      <label>Benefit value type<select name="benefitValueKind" defaultValue={offer?.benefitValueKind ?? ""}><option value="">Not set</option><option value="fixed">Fixed</option><option value="up_to">Up to</option></select><small className="rw-muted">Supply the value and value type together.</small></label>
      <label className="sm:col-span-2">Restriction summary<input name="restrictionsSummary" maxLength={500} defaultValue={offer?.restrictionsSummary} /></label>
      <label className="sm:col-span-2">Funding attestation ID<input name="fundingAttestationId" defaultValue={offer?.fundingAttestationId} placeholder="Funding reference UUID" /><small className="rw-muted">Required before funded redemption. The Rewards service verifies funding.</small></label>
    </div></fieldset>
  </>;
}

function BusinessEditor({ data, saved, error }: { data: AdminBusinessDetail; saved?: boolean; error?: boolean }) {
  return <section className="mt-6 text-[#0f111e]" aria-labelledby="admin-business-editor-title">
    <Link href="/admin/rewards/partners" className="rw-muted inline-flex min-h-11 items-center text-sm hover:underline">← All businesses</Link>
    <div className="rw-panel mt-3 grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_240px]"><div className="min-w-0"><p className="rw-kicker">Business workspace</p><h2 id="admin-business-editor-title" className="rw-page-title break-words">{data.name}</h2><p className="rw-muted text-sm">{data.legalName} · {data.category}</p><div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold"><span className="rounded-full bg-[#f8f6f0] px-3 py-1">{data.status}</span><span className="rounded-full bg-[#355cff]/10 px-3 py-1 text-[#355cff]">{data.published ? "Visible to renters" : "Private business"}</span><span className="rw-muted px-1 py-1">Version {data.version}</span></div></div><div><BusinessCommands business={data} /><p className="rw-muted mt-3 text-xs">Publication requires a complete profile, approved location and funded live offer.</p></div></div>
    <SaveNotice saved={saved} error={error} />
    {data.readinessIssues.length ? <section className="rw-panel mt-5 border-l-4 !border-l-[#355cff] p-5"><h3 className="text-sm font-semibold">Before publishing</h3><ul className="rw-muted mt-3 list-disc space-y-1 pl-5 text-sm">{data.readinessIssues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></section> : null}
    <nav aria-label="Business editor sections" className="mt-5 flex flex-wrap gap-2">{[["profile", "Profile"], ["locations", "Locations · " + data.locations.length], ["offers", "Offers · " + data.offers.length], ["journeys", "Journeys · " + data.journeys.length]].map(([target, label]) => <a href={"#" + target} className="rw-button rw-button-secondary" key={target}>{label}</a>)}<Link className="rw-button rw-button-secondary" href={"/admin/rewards/offers?business=" + encodeURIComponent(data.id) + "#ai-assistant"}>AI offer assistant <ArrowRight size={14} aria-hidden /></Link></nav>
    <div className="mt-5 grid gap-5">
      <section className="rw-panel scroll-mt-6 p-5 sm:p-6" id="profile" aria-labelledby="business-profile-title"><p className="rw-kicker">01 · Profile</p><h3 id="business-profile-title" className="mt-2 text-lg font-semibold">The business renters discover</h3><p className="rw-muted mt-2 text-sm">Keep the name, category and customer description clear and consistent.</p><form action={updateAdminBusinessProfile} className={adminFormClass}><FormIdentity partnerId={data.id} /><div className={adminFieldGrid}><label>Display name<input name="displayName" required maxLength={200} defaultValue={data.name} /></label><label>Category<input name="category" required maxLength={120} defaultValue={data.category} /></label><label className="sm:col-span-2">Customer description<textarea name="description" required minLength={20} maxLength={1000} rows={4} defaultValue={data.description} /></label><label className="sm:col-span-2">Discovery tags<input name="tags" required maxLength={900} defaultValue={data.tags.join(", ")} /><small className="rw-muted">Comma-separated, maximum 20 tags.</small></label><label>Brand colour<input name="brandTint" required pattern="#[0-9A-Fa-f]{6}" defaultValue={data.brandTint} /><small className="rw-muted">A six-digit hex colour, such as #355cff.</small></label></div><AdminSaveButton>Save business profile</AdminSaveButton></form></section>
      <section className="rw-panel scroll-mt-6 p-5 sm:p-6" id="locations" aria-labelledby="business-locations-title"><div className="flex items-center gap-3"><MapPin size={20} className="text-[#355cff]" aria-hidden /><div><p className="rw-kicker">02 · Locations</p><h3 id="business-locations-title" className="mt-1 text-lg font-semibold">Where members visit · {data.locations.length}</h3></div></div><p className="rw-muted mt-3 text-sm">Maintain addresses, coordinates and opening hours for each customer location.</p><div className="mt-5 grid gap-3"><AdminEditorDisclosure id="new-location" summary="Add a location" initialOpen={data.locations.length === 0}><form action={saveAdminLocation} className={adminFormClass}><FormIdentity partnerId={data.id} /><LocationFields /><AdminSaveButton>Create location</AdminSaveButton></form></AdminEditorDisclosure>{data.locations.map((location) => <AdminEditorDisclosure id={"location-" + location.id} key={location.id} summary={<>{location.name}<span className="rw-muted ml-3 text-xs">{location.postcode} · {location.visible ? "visible" : "hidden"}{location.primary ? " · primary" : ""} · {location.status}</span></>}><form action={saveAdminLocation} className={adminFormClass}><FormIdentity partnerId={data.id} resource="locationId" resourceId={location.id} /><LocationFields location={location} /><AdminSaveButton>Save location</AdminSaveButton></form></AdminEditorDisclosure>)}</div></section>
      <section className="rw-panel scroll-mt-6 p-5 sm:p-6" id="offers" aria-labelledby="business-offers-title"><div className="flex items-center gap-3"><Gift size={20} className="text-[#355cff]" aria-hidden /><div><p className="rw-kicker">03 · Offers</p><h3 id="business-offers-title" className="mt-1 text-lg font-semibold">Benefits worth coming back for · {data.offers.length}</h3></div></div><p className="rw-muted mt-3 text-sm">Prepare drafts, maintain live offers and review the rules that govern redemption.</p><div className="mt-5 grid gap-3"><AdminEditorDisclosure id="new-offer" summary="Create a new offer" initialOpen={data.offers.length === 0}><form action={saveAdminOffer} className={adminFormClass}><FormIdentity partnerId={data.id} /><OfferFields /><AdminSaveButton>Create offer</AdminSaveButton></form></AdminEditorDisclosure>{data.offers.map((offer) => <AdminEditorDisclosure key={offer.id} id={"offer-" + offer.id} summary={<>{offer.title}<span className="rw-muted ml-3 text-xs">{offer.status} · {offer.validFrom} → {offer.validTo}</span></>}><form action={saveAdminOffer} className={adminFormClass}><FormIdentity partnerId={data.id} resource="offerId" resourceId={offer.id} /><OfferFields offer={offer} /><AdminSaveButton>Save offer and rules</AdminSaveButton></form></AdminEditorDisclosure>)}</div></section>
      <section className="rw-panel scroll-mt-6 p-5 sm:p-6" id="journeys" aria-labelledby="business-journeys-title"><p className="rw-kicker">04 · Journeys</p><h3 id="business-journeys-title" className="mt-2 text-lg font-semibold">Repeat visits · {data.journeys.length}</h3>{data.journeys.length === 0 ? <p className="rw-muted mt-3 text-sm">No journeys have been created for this business.</p> : <div className="mt-4 grid gap-3">{data.journeys.map((journey) => <article className="grid gap-4 rounded-xl border border-[#0f111e]/10 p-4 sm:grid-cols-[minmax(0,1fr)_auto]" key={journey.id}><div><h4 className="text-sm font-semibold">{journey.name}</h4><p className="rw-muted mt-2 text-xs">{journey.visitsRequired} visits · {journey.pointsPerVisit} points per visit · {journey.rewardPoints} completion points · {journey.windowDays} days · {journey.fundingStatus} · {journey.status}</p></div>{journey.status === "active" ? <AdminCommandButton type="campaign.pause" resourceId={journey.id} label="Pause journey" needsReason={false} idempotencyKey={randomUUID()} /> : <AdminCommandButton type="campaign.approve" resourceId={journey.id} label="Activate journey" needsReason={false} idempotencyKey={randomUUID()} />}</article>)}</div>}</section>
    </div>
  </section>;
}

export async function AdminBusinessOperations({ selectedBusinessId, saved, error }: { selectedBusinessId?: string; saved?: boolean; error?: boolean } = {}) {
  const token = await adminToken();
  if (!token) return <Notice state="no-session" />;
  if (selectedBusinessId) {
    const detail = await getAdminBusiness(token, selectedBusinessId);
    return detail.state === "ok" && detail.data.id === selectedBusinessId ? <BusinessEditor data={detail.data} saved={saved} error={error} /> : <section className="mt-6"><Link href="/admin/rewards/partners" className="rw-button rw-button-secondary">← All businesses</Link><Notice state={detail.state === "ok" ? "unavailable" : detail.state} /></section>;
  }
  const result = await listAdminBusinesses(token);
  if (result.state !== "ok") return <Notice state={result.state} />;
  const summary = [
    ["Visible to renters", result.data.filter((item) => item.published).length, "Businesses in public discovery"],
    ["Ready to publish", result.data.filter((item) => !item.published && item.ready).length, "All publication requirements met"],
    ["Needs work", result.data.filter((item) => !item.published && !item.ready).length, "Complete the launch requirements"],
  ] as const;
  return <div className="mt-6 text-[#0f111e]"><div className="grid gap-3 sm:grid-cols-3" aria-label="Business publication summary">{summary.map(([label, value, note]) => <article key={label} className="rw-panel p-5"><p className="rw-muted text-xs font-semibold">{label}</p><strong className="mt-3 block text-3xl font-semibold tabular-nums">{value}</strong><p className="rw-muted mt-2 text-xs">{note}</p></article>)}</div><div className="rw-panel mt-5 flex items-start gap-4 p-5"><Building2 className="shrink-0 text-[#355cff]" size={22} aria-hidden /><p className="rw-muted text-sm">Businesses stay private while their profile, approved location and funded live offer are prepared. Detailed offer terms remain inside member accounts.</p></div><AdminBusinessDirectory businesses={result.data} actions={Object.fromEntries(result.data.map((business) => [business.id, <BusinessCommands key={business.id} business={business} />]))} /></div>;
}

export async function AdminAuditTrail() {
  const token = await adminToken();
  if (!token) return <Notice state="no-session" />;
  const result = await listAdminAudit(token);
  if (result.state !== "ok") return <Notice state={result.state} />;
  if (result.data.length === 0) return <p className="mt-4 text-sm">No operations recorded yet.</p>;
  return <div className="mt-6 overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white"><table className="w-full min-w-[640px] text-left text-sm"><caption className="sr-only">Most recent Rewards operations</caption><thead className="bg-slate-50 text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]"><tr><th className="p-3">When</th><th className="p-3">Action</th><th className="p-3">Actor</th><th className="p-3">Outcome</th><th className="p-3">Reason</th></tr></thead><tbody className="divide-y divide-slate-100">{result.data.map((entry) => <tr key={entry.id}><td className="whitespace-nowrap p-3">{new Date(entry.timestamp).toLocaleString("en-GB", { timeZone: "Europe/London" })}</td><td className="p-3"><code>{entry.action}</code>{entry.resourceId ? <small className="block text-xs text-slate-500">{entry.resource} {entry.resourceId}</small> : null}</td><td className="p-3">{entry.actorType}{entry.actorRole ? ` · ${entry.actorRole}` : ""}</td><td className="p-3">{entry.outcome}</td><td className="p-3">{entry.reason ?? "—"}</td></tr>)}</tbody></table></div>;
}
