import Link from "next/link";
import { LoyaltyRedeem } from "./LoyaltyRedeem";
import { loyaltyWhen, type MemberLoyalty as MemberLoyaltyData, type LoyaltyFailure } from "@/lib/rewards/merchant-loyalty-contract";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";

export function LoyaltyUnavailable({ code, partner = false }: { code: LoyaltyFailure; partner?: boolean }) {
  const message = code === "disabled" ? "Merchant loyalty is not open yet."
    : code === "forbidden" ? "You do not have access to this business’s loyalty programs."
      : code === "invalid" ? "Choose a valid business to continue."
        : "Loyalty progress is temporarily unavailable. Reload to check the live service state.";
  return <section className={partner ? "partner-panel merchant-loyalty" : "renter-club__panel"}>
    <h1>Merchant loyalty</h1><p role="status">{message}</p>
    <p>No rewards or progress have been estimated.</p><Link href={partner ? "/partners/portal" : "/app/rewards"}>Back to {partner ? "partner portal" : "rewards"}</Link>
  </section>;
}

export function MemberLoyalty({ data, serverNow }: { data: MemberLoyaltyData; serverNow: number }) {
  const clubEnabled = isRenterClubEnabled();
  return <div className="renter-club merchant-loyalty">
    <div className="rewards-page-head"><div><span>Renter club</span><h1>Your merchant loyalty.</h1><p>Track qualifying benefits reported as honoured by businesses and use your earned rewards.</p></div></div>
    <p>Business confirmation records a benefit being honoured. It does not verify a purchase, payment or sales. Customer spending declarations do not add progress.</p>
    {!data.rentVerified ? <section className="renter-club__notice"><h2>Verify rent to continue</h2><p>The service has not granted loyalty access.</p><Link className="renter-club__button" href="/app/rent">Verify rent</Link></section>
      : data.items.length === 0 ? <section className="renter-club__panel"><h2>No eligible loyalty programs returned</h2><p>The service returned no current programs for your membership.</p><Link href="/app/discover">Discover partners</Link></section>
        : data.items.map(program => {
          const cycles = Math.floor(program.stamps / program.threshold);
          const next = program.stamps % program.threshold;
          return <section className="renter-club__panel rewards-journey-detail" key={`${program.programId}:${program.version}`}>
            <h2>Loyalty program · version {program.version}</h2>
            <details><summary>Program and business references</summary><p>{program.programId}</p><p>{program.partnerId}</p><p>{program.membershipReference}</p></details>
            <p className="renter-club__terms">{program.terms}</p>
            <p><strong>{program.stamps.toLocaleString("en-GB")}</strong> qualifying benefits recorded. One reward cycle requires {program.threshold}.</p>
            <progress className="merchant-loyalty__progress" aria-label="Progress in current reward cycle" max={program.threshold} value={next} />
            <p>{next} of {program.threshold} in the current cycle · {cycles} completed {cycles === 1 ? "cycle" : "cycles"}.</p>
            <p>Program ends <time dateTime={program.endsAt}>{loyaltyWhen(program.endsAt)}</time>. Terms belong to this version.</p>
            <div className="merchant-loyalty__entitlements">{program.entitlements.map(entitlement => {
              const expired = Date.parse(entitlement.expiresAt) <= serverNow || Date.parse(program.endsAt) <= serverNow;
              return <article key={entitlement.id}>
                <h3>Earned reward · cycle {entitlement.cycle}</h3>
                <p>Earned <time dateTime={entitlement.earnedAt}>{loyaltyWhen(entitlement.earnedAt)}</time></p>
                <p>Use before <time dateTime={entitlement.expiresAt}>{loyaltyWhen(entitlement.expiresAt)}</time></p>
                {entitlement.status === "issued" && entitlement.redemptionId ? <><p>Activation recorded. Business honour is tracked separately.</p>{clubEnabled ? <Link className="renter-club__button" href={`/app/local-offers/${entitlement.redemptionId}`}>View recorded activation</Link> : <p>Activation confirmation is not open here yet. Contact support if you need help with this recorded reward.</p>}</>
                  : expired ? <p>The earning record remains; its redemption window has ended.</p>
                    : !clubEnabled ? <p>Loyalty activation is not open yet. Your recorded progress is still shown.</p>
                    : <LoyaltyRedeem programId={program.programId} version={program.version} entitlement={entitlement} />}
              </article>;
            })}</div>
          </section>;
        })}
    {clubEnabled ? <Link className="renter-club__text-link" href="/app/local-offers">Your local offer history →</Link> : null}
  </div>;
}
