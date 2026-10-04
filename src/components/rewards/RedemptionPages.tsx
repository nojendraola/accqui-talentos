import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheck, Clock3, Gift, ReceiptText, TimerOff } from "lucide-react";
import { ConfirmRedemption } from "@/components/rewards/ConfirmRedemption";
import { VoucherReveal } from "@/components/rewards/VoucherReveal";
import { RenterClubOfferPage } from "@/components/rewards/RenterClubPages";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { getRenterClubStatus } from "@/lib/rewards/renter-club-transport";
import {
  getMemberRedemption,
  getOfferQuote,
  isRedemptionEnabled,
  RewardsGatewayError,
  type MemberRedemption,
  type OfferQuote,
} from "@/lib/rewards/gateway";
import { REDEMPTION_STATUS_LABEL, redemptionIsOpen } from "@/lib/rewards/redemption-copy";
import type { RewardsViewModel } from "@/lib/rewards/view-model";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function when(value: string | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
}

function Back({ href, label }: { href: string; label: string }) {
  return <Link className="rewards-back" href={href}>← {label}</Link>;
}

function Unavailable({ title, copy }: { title: string; copy: string }) {
  return (
    <section className="rewards-launch-empty">
      <Gift size={24} aria-hidden />
      <div><strong>{title}</strong><p>{copy}</p></div>
      <Link href="/app/rewards">Back to rewards</Link>
    </section>
  );
}

export async function OfferDetailPage({ offerId, rewards }: { offerId?: string; rewards: RewardsViewModel }) {
  if (!offerId || !UUID.test(offerId)) notFound();
  const listed = rewards.offers.find((offer) => offer.id === offerId);

  // Only the actual catalogue's undefined cost is a standard club offer.
  // Positive-point rewards keep their existing quote/reservation contract.
  if (isRenterClubEnabled() && listed && listed.pointsCost === undefined) return <RenterClubOfferPage offerId={offerId} />;

  if (!isRedemptionEnabled()) {
    if (!listed) notFound();
    return (
      <>
        <Back href="/app/rewards" label="Back to rewards" />
        <section className="offer-hero" style={{ background: /^#[0-9a-f]{6}$/i.test(listed.tint) ? listed.tint : "#d5e6ff" }}>
          <span>{listed.partnerName} · {listed.category}</span>
          <h1>{listed.title}</h1>
          <p>{listed.description}</p>
        </section>
        <section className="offer-terms"><h2>Terms</h2><p>{listed.terms}</p></section>
        <p className="rewards-evidence-note">Using points on rewards opens soon. Nothing is reserved yet.</p>
      </>
    );
  }

  if (isRenterClubEnabled()) {
    let rentVerified: boolean | null = null;
    try { rentVerified = (await getRenterClubStatus()).rentVerified; } catch { /* Unknown never grants access. */ }
    if (rentVerified === null) return <Unavailable title="Rent status is temporarily unavailable" copy="We couldn’t verify redemption access. Nothing has been reserved here." />;
    if (!rentVerified) return <>
        <Back href="/app/rewards" label="Back to rewards" />
        <section className="rewards-launch-empty"><div><h1>Verify rent before redeeming</h1><p>All offer redemption requires verified rent, including points rewards. Your points balance alone does not grant access.</p></div><Link href="/app/rent">Verify rent →</Link></section>
      </>;
  }

  let quote: OfferQuote;
  try {
    quote = await getOfferQuote(offerId);
  } catch (error) {
    const status = error instanceof RewardsGatewayError ? error.status : undefined;
    if (status === 404) notFound();
    return (
      <>
        <Back href="/app/rewards" label="Back to rewards" />
        <Unavailable
          title={status === 409 ? "This offer isn’t available right now" : "We couldn’t load this offer"}
          copy={status === 409 ? "It may have ended or been fully claimed. Your points are untouched." : "Your points are untouched. Try again in a moment."}
        />
      </>
    );
  }

  return (
    <>
      <Back href="/app/rewards" label="Back to rewards" />
      <section className="offer-hero" style={{ background: listed && /^#[0-9a-f]{6}$/i.test(listed.tint) ? listed.tint : "#d5e6ff" }}>
        <span>{quote.partnerName}{listed ? ` · ${listed.category}` : ""}</span>
        <h1>{quote.title}</h1>
        <p>{quote.benefitSummary}</p>
      </section>
      <div className="offer-grid">
        <section className="offer-cost" aria-labelledby="offer-cost-title">
          <span className="rewards-kicker">Exact cost</span>
          <h2 id="offer-cost-title">{quote.pointsCost.toLocaleString("en-GB")} points</h2>
          <dl>
            <div><dt>Your available points</dt><dd>{quote.availablePoints.toLocaleString("en-GB")}</dd></div>
            <div><dt>Code valid for</dt><dd>{quote.voucherValidityMinutes} minutes once shown</dd></div>
            <div><dt>Cost to you</dt><dd>Free—paid with points only</dd></div>
          </dl>
          <ConfirmRedemption
            offerId={quote.offerId}
            quoteToken={quote.quoteToken}
            idempotencyKey={randomUUID()}
            pointsCost={quote.pointsCost}
            availablePoints={quote.availablePoints}
            canAfford={quote.canAfford}
            title={quote.title}
            partnerName={quote.partnerName}
          />
        </section>
        <section className="offer-terms" aria-labelledby="offer-terms-title">
          <h2 id="offer-terms-title">Before you use it</h2>
          <p>{quote.description}</p>
          <h3>Restrictions</h3>
          <p>{quote.restrictionsSummary}</p>
          <h3>Terms</h3>
          <p>{quote.terms}</p>
        </section>
      </div>
    </>
  );
}

function StatusIcon({ status }: { status: MemberRedemption["status"] }) {
  if (status === "redeemed") return <CircleCheck size={24} aria-hidden />;
  if (status === "expired" || status === "released") return <TimerOff size={24} aria-hidden />;
  return <Clock3 size={24} aria-hidden />;
}

export async function VoucherPage({ redemptionId }: { redemptionId?: string }) {
  if (!redemptionId || !UUID.test(redemptionId)) notFound();
  if (!isRedemptionEnabled()) {
    return <><Back href="/app/rewards" label="Back to rewards" /><Unavailable title="Rewards are paused" copy="Your vouchers and points are safe. Try again later." /></>;
  }
  let redemption: MemberRedemption;
  try {
    redemption = await getMemberRedemption(redemptionId);
  } catch (error) {
    if (error instanceof RewardsGatewayError && (error.status === 404 || error.code === "redemption_not_found")) notFound();
    return <><Back href="/app/rewards" label="Back to rewards" /><Unavailable title="We couldn’t load this voucher" copy="Your voucher and points are safe. Try again in a moment." /></>;
  }
  const open = redemptionIsOpen(redemption.status);
  return (
    <>
      <Back href="/app/rewards" label="Back to rewards" />
      <section className={`voucher-card is-${redemption.status}`} aria-labelledby="voucher-title">
        <div className="voucher-card__head">
          <span className="rent-result__icon"><StatusIcon status={redemption.status} /></span>
          <div>
            <span className="rewards-kicker">{redemption.partnerName} · {REDEMPTION_STATUS_LABEL[redemption.status]}</span>
            <h1 id="voucher-title">{redemption.title}</h1>
            <p>{redemption.pointsCost.toLocaleString("en-GB")} points {redemption.status === "redeemed" ? "used" : open ? "held for this voucher" : "returned to your balance"}</p>
          </div>
        </div>
        {open ? (
          <>
            <VoucherReveal redemptionId={redemption.id} alreadyShown={redemption.status === "revealed"} />
            <p className="voucher-hint">Use by {when(redemption.reservationExpiresAt)}. If it isn’t used by then, the points go back to your balance automatically.</p>
          </>
        ) : redemption.status === "redeemed" ? (
          <div className="voucher-receipt"><ReceiptText size={18} aria-hidden /> Used on {when(redemption.redeemedAt)}. Enjoy it.</div>
        ) : (
          <div className="voucher-receipt"><TimerOff size={18} aria-hidden /> This voucher wasn’t used, so its points were returned.</div>
        )}
      </section>
      <Link className="rent-button rent-button--quiet" href="/app/activity">See points activity</Link>
    </>
  );
}
