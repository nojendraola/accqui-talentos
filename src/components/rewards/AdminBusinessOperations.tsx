import { randomUUID } from "node:crypto";
import Link from "next/link";
import { AdminCommandButton } from "@/components/rewards/AdminCommandButton";
import { saveAdminLocation, saveAdminOffer, updateAdminBusinessProfile } from "@/app/admin/rewards/operations-actions";
import { authorizeSuperAdmin } from "@/lib/admin/guards";
import { getAdminBusiness, listAdminAudit, listAdminBusinesses, type AdminBusinessDetail } from "@/lib/rewards/web-admin-ops";
import { supabaseServer } from "@/lib/supabase/server";

async function adminToken(): Promise<string | null> {
  const auth = await authorizeSuperAdmin();
  if (!auth.ok) return null;
  const { data } = await (await supabaseServer()).auth.getSession();
  return data.session?.access_token && data.session.user.id === auth.ctx.userId ? data.session.access_token : null;
}

function Notice({ state }: { state: "forbidden" | "disabled" | "unavailable" | "no-session" }) {
  const copy = {
    forbidden: "Business operations need super-admin access plus an active Rewards operations membership for this login.",
    disabled: "Web business operations are switched off in this environment.",
    unavailable: "We couldn’t load businesses from the Rewards service. Nothing has changed—refresh to try again.",
    "no-session": "A current super-admin session is required.",
  }[state];
  return <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{copy}</p>;
}

function SaveNotice({ saved, error }: { saved?: boolean; error?: boolean }) {
  if (saved) return <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">Saved. The update is live in the catalogue workspace and recorded in the audit trail.</p>;
  if (error) return <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">We couldn’t save that change. Nothing was partially applied—check the fields and try again.</p>;
  return null;
}

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function LocationFields({ location }: { location?: AdminBusinessDetail["locations"][number] }) {
  return <><div className="partner-form-grid"><label>Location name<input name="name" required maxLength={200} defaultValue={location?.name} /></label><label>Postcode<input name="postcode" required maxLength={12} defaultValue={location?.postcode} /></label><label className="partner-form-wide">Address<input name="address" required maxLength={500} defaultValue={location?.address} /></label><label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required defaultValue={location?.latitude} /></label><label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required defaultValue={location?.longitude} /></label></div><fieldset className="partner-hours"><legend>Opening hours</legend>{dayNames.map((name, day) => { const hours = location?.openingHours.find((item) => item.day === day); return <div key={name}><span>{name}</span><input aria-label={`${name} opening time`} name={`opens-${day}`} type="time" defaultValue={hours?.opens} /><span>to</span><input aria-label={`${name} closing time`} name={`closes-${day}`} type="time" defaultValue={hours?.closes} /></div>; })}</fieldset><div className="partner-checks"><label><input name="visible" type="checkbox" defaultChecked={location?.visible ?? true} /> Show in discovery</label><label><input name="primary" type="checkbox" defaultChecked={location?.primary ?? false} /> Primary location</label></div></>;
}

function OfferFields({ offer }: { offer?: AdminBusinessDetail["offers"][number] }) {
  return <div className="partner-form-grid"><label>Offer title<input name="title" required maxLength={200} defaultValue={offer?.title} /></label><label>Status<select name="status" defaultValue={offer?.status === "expired" ? "paused" : offer?.status ?? "draft"}><option value="draft">Draft</option><option value="active">Active</option><option value="paused">Paused</option></select></label><label>Offer type<select name="type" defaultValue={offer?.type ?? "discount"}><option value="discount">Percentage discount</option><option value="points_bonus">Points bonus</option><option value="cashback">Cashback</option><option value="gift">Gift or free item</option></select></label><label>Discount %<input name="discountPercent" type="number" min="1" max="100" defaultValue={offer?.discountPercent} /></label><label>Bonus points<input name="pointsBonus" type="number" min="1" max="1000000" defaultValue={offer?.pointsBonus} /></label><label>Cashback (pence)<input name="cashbackPence" type="number" min="1" max="1000000" defaultValue={offer?.cashbackPence} /></label><label>Points price<input name="pointsCost" type="number" min="1" max="1000000" defaultValue={offer?.pointsCost} /></label><label>Maximum total redemptions<input name="maxRedemptions" type="number" min="1" max="10000000" defaultValue={offer?.maxRedemptions} /></label><label>Uses per member<input name="redemptionLimitPerMember" type="number" min="1" max="100" defaultValue={offer?.redemptionLimitPerMember ?? 1} /></label><label>Voucher validity (minutes)<input name="voucherValidityMinutes" type="number" min="2" max="60" defaultValue={offer?.voucherValidityMinutes ?? 10} /></label><label>Valid from<input name="validFrom" type="date" required defaultValue={offer?.validFrom} /></label><label>Valid to<input name="validTo" type="date" required defaultValue={offer?.validTo} /></label><label className="partner-form-wide">Customer description<textarea name="description" maxLength={2000} rows={3} defaultValue={offer?.description} /></label><label className="partner-form-wide">Terms and restrictions<textarea name="terms" maxLength={4000} rows={4} defaultValue={offer?.terms} /></label><label className="partner-form-wide">Short benefit summary<input name="benefitSummary" maxLength={280} defaultValue={offer?.benefitSummary} /></label><label>Benefit value (pence)<input name="benefitValuePence" type="number" min="1" max="100000" defaultValue={offer?.benefitValuePence} /></label><label>Benefit value type<select name="benefitValueKind" defaultValue={offer?.benefitValueKind ?? ""}><option value="">Not set</option><option value="fixed">Fixed</option><option value="up_to">Up to</option></select></label><label className="partner-form-wide">Restriction summary<input name="restrictionsSummary" maxLength={500} defaultValue={offer?.restrictionsSummary} /></label><label className="partner-form-wide">Funding attestation ID<input name="fundingAttestationId" placeholder="Required before funded redemption" defaultValue={offer?.fundingAttestationId} /></label></div>;
}

function BusinessEditor({ data, saved, error }: { data: AdminBusinessDetail; saved?: boolean; error?: boolean }) {
  return <section className="mt-8" aria-labelledby="admin-business-editor-title"><Link href="/admin/rewards/partners" className="text-sm font-semibold text-[var(--brand-gray-admin)] hover:text-[var(--brand-navy)]">← All businesses</Link><div className="mt-5 flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-[0.15em] text-[var(--brand-gold)]">Super Admin · full catalogue control</p><h1 id="admin-business-editor-title" className="mt-2 text-3xl font-bold">{data.name}</h1><p className="mt-2 text-sm text-[var(--brand-gray-admin)]">{data.legalName} · Version {data.version} · {data.published ? "Visible to renters" : "Hidden from renters"}</p></div><div className="grid min-w-56 gap-2">{data.published ? <AdminCommandButton type="catalogue.partner.hide" resourceId={data.id} label="Hide from renters" needsReason idempotencyKey={randomUUID()} /> : <AdminCommandButton type="catalogue.partner.publish" resourceId={data.id} label="Publish to renters" needsReason={false} disabled={!data.ready} idempotencyKey={randomUUID()} />}{data.status === "active" ? <AdminCommandButton type="partner.suspend" resourceId={data.id} label="Suspend business" needsReason tone="danger" idempotencyKey={randomUUID()} /> : data.status === "suspended" ? <AdminCommandButton type="partner.reinstate" resourceId={data.id} label="Reinstate business" needsReason idempotencyKey={randomUUID()} /> : null}</div></div><SaveNotice saved={saved} error={error} />{data.readinessIssues.length ? <section className="mt-5 rounded-[var(--radius-lg)] border border-amber-200 bg-amber-50 p-5"><h2 className="font-bold text-amber-950">Before publishing</h2><ul className="mt-2 list-disc pl-5 text-sm text-amber-900">{data.readinessIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul></section> : null}
  <div className="partner-stack mt-6"><details className="partner-panel" open><summary>Business profile</summary><form action={updateAdminBusinessProfile} className="partner-form"><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="idempotencyKey" value={randomUUID()} /><div className="partner-form-grid"><label>Display name<input name="displayName" required maxLength={200} defaultValue={data.name} /></label><label>Category<input name="category" required maxLength={120} defaultValue={data.category} /></label><label className="partner-form-wide">Customer description<textarea name="description" required minLength={20} maxLength={1000} rows={5} defaultValue={data.description} /></label><label className="partner-form-wide">Discovery tags<input name="tags" required maxLength={900} defaultValue={data.tags.join(", ")} /><small>Comma-separated, maximum 20 tags.</small></label><label>Brand colour<input name="brandTint" required pattern="#[0-9A-Fa-f]{6}" defaultValue={data.brandTint} /></label></div><button type="submit">Save business profile</button></form></details>
  <details className="partner-panel" open={data.locations.length === 0}><summary>Locations ({data.locations.length})</summary><div className="partner-stack"><details className="partner-panel"><summary>Add a location</summary><form action={saveAdminLocation} className="partner-form"><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="idempotencyKey" value={randomUUID()} /><LocationFields /><button type="submit">Create location</button></form></details>{data.locations.map((location) => <details className="partner-panel" key={location.id}><summary><span>{location.name}</span><b className={`portal-status ${location.visible ? "portal-status--active" : ""}`}>{location.visible ? "visible" : "hidden"}</b></summary><form action={saveAdminLocation} className="partner-form"><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="locationId" value={location.id} /><input type="hidden" name="idempotencyKey" value={randomUUID()} /><LocationFields location={location} /><button type="submit">Save location</button></form></details>)}</div></details>
  <details className="partner-panel" open={data.offers.length === 0}><summary>Offers and redemption rules ({data.offers.length})</summary><div className="partner-stack"><details className="partner-panel"><summary>Create a new offer</summary><form action={saveAdminOffer} className="partner-form"><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="idempotencyKey" value={randomUUID()} /><OfferFields /><button type="submit">Create offer</button></form></details>{data.offers.map((offer) => <details className="partner-panel" key={offer.id}><summary><span>{offer.title}</span><b className={`portal-status portal-status--${offer.status}`}>{offer.status}</b></summary><form action={saveAdminOffer} className="partner-form"><input type="hidden" name="partnerId" value={data.id} /><input type="hidden" name="offerId" value={offer.id} /><input type="hidden" name="idempotencyKey" value={randomUUID()} /><OfferFields offer={offer} /><button type="submit">Save offer and rules</button></form></details>)}</div></details>
  <details className="partner-panel"><summary>Repeat-visit journeys ({data.journeys.length})</summary>{data.journeys.length === 0 ? <p className="mt-4">No journeys have been created for this business.</p> : <div className="partner-stack">{data.journeys.map((journey) => <article className="rounded-xl border border-slate-200 p-4" key={journey.id}><div className="flex flex-wrap items-center justify-between gap-3"><div><strong>{journey.name}</strong><p className="mt-1 text-xs text-slate-500">{journey.visitsRequired} visits · {journey.pointsPerVisit} points per visit · {journey.rewardPoints} completion points · {journey.windowDays} days · {journey.fundingStatus}</p></div>{journey.status === "active" ? <AdminCommandButton type="campaign.pause" resourceId={journey.id} label="Pause journey" needsReason={false} idempotencyKey={randomUUID()} /> : <AdminCommandButton type="campaign.approve" resourceId={journey.id} label="Activate journey" needsReason={false} idempotencyKey={randomUUID()} />}</div></article>)}</div>}</details></div></section>;
}

export async function AdminBusinessOperations({ selectedBusinessId, saved, error }: { selectedBusinessId?: string; saved?: boolean; error?: boolean } = {}) {
  const token = await adminToken();
  if (!token) return <section className="mt-8"><h2 className="text-xl font-bold">Businesses</h2><Notice state="no-session" /></section>;
  if (selectedBusinessId) {
    const detail = await getAdminBusiness(token, selectedBusinessId);
    return detail.state === "ok" ? <BusinessEditor data={detail.data} saved={saved} error={error} /> : <section className="mt-8"><Link href="/admin/rewards/partners" className="text-sm font-semibold">← All businesses</Link><Notice state={detail.state} /></section>;
  }
  const result = await listAdminBusinesses(token);
  const businesses = result.state === "ok" ? result.data : [];
  const visible = businesses.filter((item) => item.published).length;
  const ready = businesses.filter((item) => !item.published && item.ready).length;
  const blocked = businesses.filter((item) => !item.published && !item.ready).length;
  return (
    <section className="mt-8" aria-labelledby="admin-businesses-title">
      <div className="grid gap-3 sm:grid-cols-3" aria-label="Partner publication summary">
        {[
          ["Live", visible, "Visible in public rewards"],
          ["Ready", ready, "Can be published now"],
          ["Needs work", blocked, "Missing launch requirements"],
        ].map(([label, value, note]) => <article key={label} className="rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-5 shadow-sm">
          <span className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--brand-gray-admin)]">{label}</span>
          <strong className="mt-2 block text-3xl tabular-nums text-[var(--brand-navy)]">{value}</strong>
          <small className="mt-1 block text-xs text-[var(--brand-gray-admin)]">{note}</small>
        </article>)}
      </div>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="admin-businesses-title" className="text-xl font-bold">Publication queue</h2>
          <p className="mt-1 max-w-3xl text-sm text-[var(--brand-gray-admin)]">A business reaches public discovery only after its profile, approved location and funded live offer are complete. Detailed offer terms remain inside member accounts.</p>
        </div>
        <a href="#new-partner" className="text-sm font-semibold text-[var(--brand-navy)] underline decoration-[var(--brand-gold)] underline-offset-4">Add a business</a>
      </div>
      {result.state !== "ok" ? <Notice state={result.state} /> : result.data.length === 0 ? (
        <div className="mt-4 rounded-[var(--radius-lg)] border border-dashed border-[var(--brand-navy)]/20 bg-white p-6">
          <h3 className="text-base font-bold text-[var(--brand-navy)]">Start with the first launch partner</h3>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--brand-gray-admin)]">Create the business privately below. Its team can then complete the profile, location and offer before anything appears to renters.</p>
          <a href="#new-partner" className="mt-4 inline-flex rounded-xl bg-[var(--brand-navy)] px-4 py-2.5 text-sm font-semibold text-white">Create private business</a>
        </div>
      ) : (
        <div className="mt-4 grid gap-3">
          {result.data.map((item) => (
            <article key={item.id} className="grid gap-4 rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white p-5 shadow-sm md:grid-cols-[1fr_auto]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-base">{item.name}</strong>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{item.category}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.status === "active" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{item.status}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.published ? "bg-blue-50 text-blue-800" : "bg-slate-100 text-slate-700"}`}>{item.published ? "Visible to renters" : "Hidden"}</span>
                </div>
                <p className="mt-2 text-xs text-[var(--brand-gray-admin)]">{item.visibleLocationCount}/{item.locationCount} approved locations · {item.activeOfferCount} active offers · ID <code>{item.id}</code></p>
                {item.readinessIssues.length > 0 ? <ul className="mt-2 list-disc pl-5 text-xs text-amber-800">{item.readinessIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : null}
              </div>
              <div className="grid content-start gap-2 md:w-56">
                <Link className="portal-secondary text-center" href={`/admin/rewards/partners?business=${item.id}`}>Manage everything</Link>
                {item.published
                  ? <AdminCommandButton type="catalogue.partner.hide" resourceId={item.id} label="Hide from renters" needsReason idempotencyKey={randomUUID()} />
                  : <AdminCommandButton type="catalogue.partner.publish" resourceId={item.id} label="Publish to renters" needsReason={false} disabled={!item.ready} idempotencyKey={randomUUID()} />}
                {item.status === "active"
                  ? <AdminCommandButton type="partner.suspend" resourceId={item.id} label="Suspend business" needsReason tone="danger" idempotencyKey={randomUUID()} />
                  : item.status === "suspended" ? <AdminCommandButton type="partner.reinstate" resourceId={item.id} label="Reinstate business" needsReason idempotencyKey={randomUUID()} /> : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export async function AdminAuditTrail() {
  const token = await adminToken();
  if (!token) return <Notice state="no-session" />;
  const result = await listAdminAudit(token);
  if (result.state !== "ok") return <Notice state={result.state} />;
  if (result.data.length === 0) return <p className="mt-4 text-sm">No operations recorded yet.</p>;
  return <div className="mt-6 overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--brand-navy)]/10 bg-white"><table className="w-full min-w-[640px] text-left text-sm"><caption className="sr-only">Most recent Rewards operations</caption><thead className="bg-slate-50 text-xs uppercase tracking-wide text-[var(--brand-gray-admin)]"><tr><th className="p-3">When</th><th className="p-3">Action</th><th className="p-3">Actor</th><th className="p-3">Outcome</th><th className="p-3">Reason</th></tr></thead><tbody className="divide-y divide-slate-100">{result.data.map((entry) => <tr key={entry.id}><td className="whitespace-nowrap p-3">{new Date(entry.timestamp).toLocaleString("en-GB", { timeZone: "Europe/London" })}</td><td className="p-3"><code>{entry.action}</code>{entry.resourceId ? <small className="block text-xs text-slate-500">{entry.resource} {entry.resourceId}</small> : null}</td><td className="p-3">{entry.actorType}{entry.actorRole ? ` · ${entry.actorRole}` : ""}</td><td className="p-3">{entry.outcome}</td><td className="p-3">{entry.reason ?? "—"}</td></tr>)}</tbody></table></div>;
}
