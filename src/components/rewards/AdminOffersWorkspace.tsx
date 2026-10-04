import "server-only";

import Link from "next/link";
import { ArrowRight, Gift, Sparkles } from "lucide-react";
import { z } from "zod";
import { AdminOfferDirectory, type AdminOfferRow } from "@/components/rewards/AdminBusinessDirectory";
import { AdminDealAssistant } from "@/components/rewards/AdminDealAssistant";
import { isDealAssistantEnabled } from "@/lib/rewards/deal-assistant";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";
import { getAdminBusiness, listAdminBusinesses } from "@/lib/rewards/web-admin-ops";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";

function OffersHeader({ showAssistant = false }: { showAssistant?: boolean }) {
  return <section className="rw-panel flex flex-wrap items-start justify-between gap-5 p-5 sm:p-6" aria-labelledby="offers-workspace-title">
    <div className="max-w-2xl"><p className="rw-kicker">Daily workspace · offers</p><h1 id="offers-workspace-title" className="rw-page-title mt-2">Make every offer count.</h1><p className="rw-muted mt-3 text-sm leading-6">Review offers across your businesses, refine the customer benefit and keep dates and redemption rules clear. Publication and funding checks remain with the Rewards service.</p><p className="rw-muted mt-3 text-xs">The pilot offers desk manages distribution vouchers in a separate recipient voucher store. Its vouchers are separate from this business offer catalogue and member redemptions; desk access is checked when you open it.</p></div>
    <div className="grid gap-2">{showAssistant ? <a href="#offer-assistant-selection" className="rw-button"><Sparkles size={16} aria-hidden /> AI deal assistant <ArrowRight size={16} aria-hidden /></a> : <Link href="/admin/rewards/partners" className="rw-button rw-button-secondary">Business directory <ArrowRight size={16} aria-hidden /></Link>}<Link href="/offers-desk" className="rw-button rw-button-secondary">Pilot offers desk (distribution vouchers) <ArrowRight size={16} aria-hidden /></Link></div>
  </section>;
}

function OffersNotice({ state }: { state: "no-session" | "forbidden" | "disabled" | "unavailable" }) {
  const copy = {
    "no-session": "A current super-admin session is required to load offers.",
    forbidden: "Offer operations need super-admin access and an active Rewards operations membership.",
    disabled: "Web offer operations are switched off in this environment.",
    unavailable: "The Rewards service could not load offers. Refresh to try again.",
  }[state];
  return <section className="rw-panel mt-6 p-6" role="status"><h2 className="text-lg font-semibold">Offers could not be loaded</h2><p className="rw-muted mt-2 text-sm leading-6">{copy}</p></section>;
}

export async function AdminOffersWorkspace({ selectedBusinessId }: { selectedBusinessId?: string } = {}) {
  let token: string;
  try {
    await requireRewardsSuperAdmin();
    token = await rewardsApiBearerCredential();
  } catch {
    return <div className="mt-6 text-[#0f111e]"><OffersHeader /><OffersNotice state="no-session" /></div>;
  }
  const result = await listAdminBusinesses(token);
  if (result.state !== "ok") return <div className="mt-6 text-[#0f111e]"><OffersHeader /><OffersNotice state={result.state} /></div>;

  // The upstream directory is bounded to 100 businesses. Four workers preserve
  // that bound without launching one request per business at the same time.
  const details: Awaited<ReturnType<typeof getAdminBusiness>>[] = new Array(result.data.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(4, result.data.length) }, async () => {
    while (nextIndex < result.data.length) {
      const index = nextIndex++;
      try {
        details[index] = await getAdminBusiness(token, result.data[index].id);
      } catch {
        details[index] = { state: "unavailable" };
      }
    }
  }));

  const selectedIndex = result.data.findIndex((business) => business.id === selectedBusinessId);
  let selected = selectedIndex >= 0 ? details[selectedIndex] : undefined;
  if (selectedBusinessId && selectedIndex < 0 && z.uuid().safeParse(selectedBusinessId).success) {
    try { selected = await getAdminBusiness(token, selectedBusinessId); }
    catch { selected = { state: "unavailable" }; }
  }
  const selectedBusiness = selected?.state === "ok" && selected.data.id === selectedBusinessId ? selected.data : undefined;

  const rows: AdminOfferRow[] = [];
  const loaded: { id: string; name: string }[] = [];
  const failed: { id: string; name: string; state: string }[] = [];
  details.forEach((detail, index) => {
    const business = result.data[index];
    if (detail.state !== "ok" || detail.data.id !== business.id) {
      failed.push({ id: business.id, name: business.name, state: detail.state === "ok" ? "unavailable" : detail.state });
      return;
    }
    loaded.push({ id: business.id, name: detail.data.name });
    detail.data.offers.forEach((offer) => rows.push({ businessId: business.id, businessName: detail.data.name, published: detail.data.published, businessStatus: detail.data.status, offer }));
  });
  loaded.sort((a, b) => a.name.localeCompare(b.name, "en-GB"));
  const summary = [
    ["Active", rows.filter((row) => row.offer.status === "active").length, "Service-reported offer status"],
    ["Drafts", rows.filter((row) => row.offer.status === "draft").length, "Prepare for review"],
    ["Paused / expired", rows.filter((row) => row.offer.status === "paused" || row.offer.status === "expired").length, "Review terms and dates"],
    ["No funding reference", rows.filter((row) => !row.offer.fundingAttestationId).length, "Complete funding details"],
  ] as const;

  return <div className="mt-6 text-[#0f111e]">
    <OffersHeader showAssistant />
    <section id="offer-assistant-selection" className="rw-panel mt-5 scroll-mt-6 p-5 sm:p-6" aria-labelledby="assistant-selection-title"><p className="rw-kicker">Create with AI</p><h2 id="assistant-selection-title" className="mt-2 text-lg font-semibold">Choose the business behind the deal</h2><p className="rw-muted mt-2 text-sm">Analyse an agreement, review the suggested fields, then create a draft for this business.</p>
      {result.data.length ? <form action="/admin/rewards/offers" method="get" className="mt-4 flex flex-wrap items-end gap-3"><label className="grid min-w-0 gap-2 text-xs font-semibold">Business<select name="business" required defaultValue={selectedIndex >= 0 ? selectedBusinessId : ""} className="min-h-11 max-w-full rounded-xl border border-[#0f111e]/15 bg-white px-3 text-sm"><option value="">Select a business</option>{result.data.map((business) => <option key={business.id} value={business.id}>{business.name} · {business.status}</option>)}</select></label><button type="submit" className="rw-button">Open assistant <ArrowRight size={16} aria-hidden /></button></form> : <p className="rw-muted mt-3 text-sm">Add a business to start preparing an offer.</p>}
    </section>
    {selectedBusinessId ? selectedBusiness ? selectedBusiness.status === "active" ? <AdminDealAssistant key={selectedBusiness.id} businessId={selectedBusiness.id} businessName={selectedBusiness.name} enabled={isSuperAdminOperationsEnabled() && isDealAssistantEnabled()} /> : <p role="status" className="rw-panel mt-5 p-5">Select an active business to prepare an AI offer draft.</p> : <OffersNotice state={selected && selected.state !== "ok" ? selected.state : "unavailable"} /> : null}
    <p className="rw-muted mt-4 text-xs">Loaded {loaded.length} of {result.data.length} businesses. Counts below cover loaded offers only.{result.data.length === 100 ? " The directory is limited to the first 100 businesses returned by the service." : ""}</p>
    {loaded.length > 0 || result.data.length === 0 ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Loaded offer summary">{summary.map(([label, count, note]) => <article className="rw-panel p-5" key={label}><p className="rw-muted text-xs font-semibold">{label}</p><strong className="mt-3 block text-3xl font-semibold tabular-nums">{count}</strong><p className="rw-muted mt-2 text-xs">{note}</p></article>)}</div> : null}
    {failed.length ? <section role="status" className="rw-panel mt-5 border-l-4 !border-l-[#355cff] p-5"><h3 className="font-semibold">{loaded.length ? "Some businesses could not be loaded" : "Business offer details are unavailable"}</h3><p className="rw-muted mt-2 text-sm leading-6">Refresh to retry. These businesses are excluded from the offer counts and library.</p><ul className="mt-3 grid gap-2 text-sm">{failed.map((business) => <li key={business.id}><Link className="font-semibold text-[#355cff] underline underline-offset-4" href={`/admin/rewards/partners?business=${encodeURIComponent(business.id)}`}>{business.name}</Link><span className="rw-muted"> · {business.state === "forbidden" ? "Access unavailable" : business.state === "disabled" ? "Operations switched off" : "Details unavailable"}</span></li>)}</ul></section> : null}
    {result.data.length === 0 ? <section className="rw-panel mt-6 p-6"><Gift size={28} aria-hidden className="text-[#355cff]" /><h3 className="mt-4 text-xl font-semibold">Start with a business, then its first offer</h3><p className="rw-muted mt-2 max-w-xl text-sm leading-6">Your business directory is empty. Create a private business and complete its profile before adding an offer.</p><Link className="rw-button mt-5" href="/admin/rewards/partners#new-partner">Add a business <ArrowRight size={16} aria-hidden /></Link></section>
      : loaded.length ? <AdminOfferDirectory rows={rows} businesses={loaded} /> : null}
  </div>;
}
