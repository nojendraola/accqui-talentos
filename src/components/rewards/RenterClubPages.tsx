import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RenterClubRedeem } from "./RenterClubRedeem";
import { RenterClubConfirmation } from "./RenterClubConfirmation";
import { RenterClubCard } from "./RenterClubCard";
import { NativeWalletActions } from "./NativeWalletActions";
import { nativeWalletLinksEnabled } from "@/lib/rewards/native-wallet-transport";
import { clubConfirmationIsLive, clubUuidSchema, clubWhen, isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { getClubRedemption, getClubRedemptions, getRenterClubOffer, getRenterClubStatus, RenterClubError } from "@/lib/rewards/renter-club-transport";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { getRewardsMemberProfile } from "@/lib/rewards/gateway";
import type { RewardsViewModel } from "@/lib/rewards/view-model";
import "./renter-club.css";

function Unavailable({ disabled = false }: { disabled?: boolean }) {
  return <div className="renter-club"><section className="renter-club__panel"><h1>{disabled ? "Local offers are not open yet" : "Local offers are temporarily unavailable"}</h1><p>{disabled ? "Nothing has been activated." : "We couldn’t confirm the live service state. Reload this page or check your history before trying again."}</p><Link href="/app/rewards">Back to rewards →</Link></section></div>;
}

// Resolve I/O and a single clock snapshot outside React rendering. A failed
// read is unknown, never an empty list, a sample member or permission to redeem.
async function loadOffer(offerId: string) {
  try {
    const [status, offer] = await Promise.all([getRenterClubStatus(), getRenterClubOffer(offerId)]);
    return { status, offer };
  } catch (error) {
    if (error instanceof RenterClubError && error.code === "not_found") notFound();
    return null;
  }
}

async function loadHistory() {
  try {
    const [status, items] = await Promise.all([getRenterClubStatus(), getClubRedemptions()]);
    return { status, items, serverNow: Date.now() };
  } catch { return null; }
}

async function loadConfirmation(redemptionId: string) {
  try {
    const redemption = await getClubRedemption(redemptionId);
    return { redemption, serverNow: Date.now() };
  } catch (error) {
    if (error instanceof RenterClubError && error.code === "not_found") notFound();
    return null;
  }
}

async function loadMembership() {
  try {
    const identity = await currentBrowserIdentity();
    if (!identity.ok || !identity.identity.verifiedEmail) return null;
    const [status, profile] = await Promise.all([getRenterClubStatus(), getRewardsMemberProfile(identity.identity)]);
    return { status, profile };
  } catch { return null; }
}

export async function RenterClubOfferPage({ offerId }: { offerId: string }) {
  if (!clubUuidSchema.safeParse(offerId).success) notFound();
  if (!isRenterClubEnabled()) return <Unavailable disabled />;
  const data = await loadOffer(offerId);
  if (!data) return <Unavailable />;
  const { status, offer } = data;
  return <div className="renter-club">
      <Link className="rewards-back" href="/app/rewards">← Back to rewards</Link>
      <section className="renter-club__offer"><span className="renter-club__eyebrow">{offer.partnerName} · Standard member offer</span><h1>{offer.title}</h1><p>{offer.description}</p><strong className="renter-club__zero">0 points</strong><p>No minimum points balance. Verified rent is required before redemption.</p></section>
      <div className="renter-club__offer-grid">
        <section className="renter-club__panel"><h2>At the till</h2>
          {!status.rentVerified ? <div className="renter-club__notice"><p>Verify your rent before redeeming any offer. Membership alone does not grant redemption access.</p><Link className="renter-club__button" href="/app/rent">Verify rent</Link></div>
            : !offer.eligible ? <p>This offer is not available to redeem right now. The service has not granted access.</p>
              : <RenterClubRedeem offer={offer} idempotencyKey={randomUUID()} />}
        </section>
        <section className="renter-club__panel"><h2>Before you redeem</h2><p>Offer valid to: <time dateTime={offer.validTo}>{offer.validTo}</time></p><h3>Terms</h3><p className="renter-club__terms">{offer.terms}</p></section>
      </div>
    </div>;
}

export async function RenterClubHistoryPage() {
  if (!isRenterClubEnabled()) return <Unavailable disabled />;
  const data = await loadHistory();
  if (!data) return <Unavailable />;
  const { status, items, serverNow } = data;
  return <div className="renter-club">
      <div className="rewards-page-head"><div><span>Renter club</span><h1>Your local offers.</h1><p>Your activations and benefits confirmed by businesses, separate from your points vouchers.</p></div></div>
      {!status.rentVerified ? <p className="renter-club__notice">Verify rent before redeeming another offer. <Link href="/app/rent">Check rent verification →</Link></p> : null}
      <section className="renter-club__history" aria-label="Local offer history">
        {items.length === 0 ? <div className="renter-club__panel"><h2>No local offers activated yet</h2><p>Standard offers cost zero points after rent verification. Each offer’s availability and terms are checked by the service.</p></div> : items.map((item) => <Link key={item.id} href={`/app/local-offers/${item.id}`}><div><strong>{item.offerTitle}</strong><span>{item.partnerName}</span><time dateTime={item.activatedAt}>{clubWhen(item.activatedAt)}</time></div><div><b>{item.status === "honoured" ? "Honoured by business" : clubConfirmationIsLive(item, serverNow) ? "Live confirmation" : "Activation · live ended"}</b><span>0 points · {item.reference}</span>{item.spendBand ? <small>Declared spending range saved</small> : null}</div></Link>)}
      </section>
      <Link className="renter-club__text-link" href="/app/rewards">Browse rewards →</Link>
    </div>;
}

export async function RenterClubConfirmationPage({ redemptionId }: { redemptionId?: string }) {
  if (!redemptionId || !clubUuidSchema.safeParse(redemptionId).success) notFound();
  if (!isRenterClubEnabled()) return <Unavailable disabled />;
  const data = await loadConfirmation(redemptionId);
  if (!data) return <Unavailable />;
  return <RenterClubConfirmation redemption={data.redemption} serverNow={data.serverNow} />;
}

export async function RenterClubMembership({ rewards }: { rewards: RewardsViewModel }) {
  if (!isRenterClubEnabled()) return null;
  // The current view model has no name. Use the SAME verified Rewards profile
  // boundary as the shell, and never a preview/sample balance or identity.
  if (rewards.mode !== "live") return <p className="renter-club renter-club__notice">Your live membership card is temporarily unavailable.</p>;
  const data = await loadMembership();
  if (!data) return <p className="renter-club renter-club__notice">Your live membership card is temporarily unavailable.</p>;
  return <><RenterClubCard displayName={data.profile.displayName} availablePoints={rewards.balance.available} status={data.status} /><NativeWalletActions enabled={nativeWalletLinksEnabled()} /></>;
}
