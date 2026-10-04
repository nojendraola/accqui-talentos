import { randomUUID } from "node:crypto";
import { getClubPartnerActivity, getClubPartnerSummary } from "@/lib/rewards/renter-club-partner";
import { clubConfirmationIsLive, isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { ClubBenefitConfirm } from "./ClubBenefitConfirm";

const spendLabels = { under_10: "Under £10", "10_24": "£10–£24.99", "25_49": "£25–£49.99", "50_99": "£50–£99.99", "100_plus": "£100 or more" } as const;

async function loadActivity(partnerId: string) {
  const [items, summary] = await Promise.all([getClubPartnerActivity(partnerId), getClubPartnerSummary(partnerId)]);
  return { items, summary, fetchedAt: Date.now() };
}

export async function ClubPartnerActivity({ partnerId, canConfirm = false }: { partnerId: string; canConfirm?: boolean }) {
  if (!isRenterClubEnabled()) return null;
  let snapshot;
  try { snapshot = await loadActivity(partnerId); }
  catch { return <section className="partner-panel"><h2>Local offer activity</h2><p role="status">Activity is unavailable. No numbers have been estimated.</p></section>; }
  const { items, summary, fetchedAt } = snapshot;
  return <section className="partner-panel" aria-labelledby="club-partner-title">
    <span className="portal-kicker">Last 30 days · latest {items.length} records shown</span><h2 id="club-partner-title">Local offer activity</h2>
    <div className="partner-metrics"><article><span>Customer activations</span><strong>{summary.activationCount}</strong><small>Not proof of a purchase</small></article><article><span>Benefits honoured</span><strong>{summary.honouredCount}</strong><small>Confirmed by your business</small></article><article><span>Unique members</span><strong>{summary.uniqueMembers}</strong><small>With a recorded activation</small></article><article><span>Returning members</span><strong>{summary.repeatMembers}</strong><small>Two or more honoured benefits</small></article></div>
    <p>{summary.declaredSpendCount} optional spending reports · not verified sales. {Object.entries(summary.spendBands).map(([band, total]) => `${spendLabels[band as keyof typeof spendLabels]}: ${total}`).join(" · ")}</p>
    <p className="partner-note">Check the customer’s live reference at the till, apply the agreed benefit, then confirm it here. Rent documents never appear in your dashboard.</p>
    {items.length === 0 ? <p>No local offer activations recorded yet.</p> : <ul className="partner-records">{items.map((item) => <li key={item.id}>
      <strong>{item.offerTitle}</strong><p>{item.reference} · {new Date(item.activatedAt).toLocaleString("en-GB", { timeZone: "Europe/London" })}</p>
      {item.status === "honoured" ? <span>Benefit honoured</span> : Date.parse(item.activatedAt) > fetchedAt ? <span>Live confirmation has not started</span> : !clubConfirmationIsLive(item, fetchedAt) ? <span>Live confirmation expired · activation retained</span> : canConfirm ? <ClubBenefitConfirm partnerId={partnerId} redemptionId={item.id} idempotencyKey={randomUUID()} /> : <span>Live activation · read-only access</span>}
      {item.spendBand ? <p>Customer-declared range: {spendLabels[item.spendBand]}</p> : null}
    </li>)}</ul>}
  </section>;
}
