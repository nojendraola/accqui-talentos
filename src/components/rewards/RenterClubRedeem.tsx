"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { redeemClubOffer } from "@/app/app/club-actions";
import type { ClubActivateState, ClubOffer } from "@/lib/rewards/renter-club-contract";

export function RenterClubRedeem({ offer, idempotencyKey }: { offer: ClubOffer; idempotencyKey: string }) {
  const initial: ClubActivateState = { status: "idle", idempotencyKey };
  const [state, action, pending] = useActionState(redeemClubOffer, initial);
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirming) confirmRef.current?.focus(); }, [confirming]);
  useEffect(() => { if (state.status === "failed") errorRef.current?.focus(); }, [state]);

  // Server page checks rent independently. Ineligible API quotes never mount a CTA.
  if (!offer.eligible) return <p>This offer is not available to redeem right now.</p>;

  return <div className="renter-club__redeem">
    {state.status === "failed" ? <div className="renter-club__notice" role="alert" tabIndex={-1} ref={errorRef}>
      <p>{state.message}</p>
      {state.verifyRent ? <Link href="/app/rent">Check rent verification</Link> : null}
      <Link href="/app/local-offers">Check local offer history</Link>
      {!state.retryable ? <a href={`/app/offer/${offer.offerId}`}>Reload offer</a> : null}
    </div> : null}
    {!confirming ? <button type="button" className="renter-club__button" ref={openRef} onClick={() => setConfirming(true)}>Redeem</button> :
      <div className="renter-club__staff-ready" ref={confirmRef} tabIndex={-1} role="group" aria-labelledby="club-staff-ready-title">
        <h3 id="club-staff-ready-title">Are staff ready at {offer.partnerName}?</h3>
        <p>Confirm at the till for {offer.title}. Your live confirmation starts when the service accepts it. No points are needed or used.</p>
        <form action={action}>
          <input type="hidden" name="offerId" value={offer.offerId} />
          <input type="hidden" name="quoteToken" value={offer.quoteToken} />
          <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
          <input type="hidden" name="staffReady" value="yes" />
          <div className="renter-club__actions">
            <button type="submit" className="renter-club__button" disabled={pending || (state.status === "failed" && !state.retryable)}>{pending ? "Confirming…" : "Staff are ready — confirm"}</button>
            <button type="button" className="renter-club__button renter-club__button--quiet" disabled={pending} onClick={() => { setConfirming(false); requestAnimationFrame(() => openRef.current?.focus()); }}>Not yet</button>
          </div>
        </form>
      </div>}
  </div>;
}
