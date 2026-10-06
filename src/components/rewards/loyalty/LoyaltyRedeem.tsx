"use client";
import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { redeemLoyaltyReward } from "@/app/app/loyalty/actions";
import type { LoyaltyActionState, LoyaltyEntitlement } from "@/lib/rewards/merchant-loyalty-contract";

export function LoyaltyRedeem({ programId, version, entitlement }: { programId: string; version: number; entitlement: LoyaltyEntitlement }) {
  const [state, action, pending] = useActionState(redeemLoyaltyReward, { status: "idle" } as LoyaltyActionState);
  const [confirming, setConfirming] = useState(false);
  const [expired, setExpired] = useState(false);
  const titleId = useId(), confirmRef = useRef<HTMLDivElement>(null), errorRef = useRef<HTMLDivElement>(null), buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirming) confirmRef.current?.focus(); }, [confirming]);
  useEffect(() => { if (state.status === "failed") errorRef.current?.focus(); }, [state]);
  useEffect(() => {
    const check = () => setExpired(Date.parse(entitlement.expiresAt) <= Date.now());
    check();
    const interval = setInterval(check, 1000);
    return () => clearInterval(interval);
  }, [entitlement.expiresAt]);
  if (expired) return <p role="status">This reward’s redemption window has ended. Reload to check its recorded state.</p>;
  return <div className="renter-club__redeem">
    {state.status === "failed" ? <div className="renter-club__notice" role="alert" tabIndex={-1} ref={errorRef}>
      <p>{state.message}</p><Link href="/app/local-offers">Check local offer history</Link>
      {state.verifyRent ? <Link href="/app/rent">Check rent verification</Link> : null}
      {!state.retryable ? <button type="button" className="renter-club__button renter-club__button--quiet" onClick={() => window.location.reload()}>Reload progress</button> : null}
    </div> : null}
    {!confirming ? <button type="button" className="renter-club__button" ref={buttonRef} onClick={() => setConfirming(true)}>Redeem earned reward</button> :
      <div className="renter-club__staff-ready" role="group" aria-labelledby={titleId} tabIndex={-1} ref={confirmRef}>
        <h3 id={titleId}>Are staff ready to honour this reward?</h3>
        <p>Check the terms with the business. Your live confirmation starts only when the service accepts this earned reward. No points are needed or used.</p>
        <form action={action}>
          <input type="hidden" name="programId" value={programId} /><input type="hidden" name="version" value={version} />
          <input type="hidden" name="entitlementId" value={entitlement.id} /><input type="hidden" name="staffReady" value="yes" />
          <div className="renter-club__actions">
            <button className="renter-club__button" type="submit" disabled={pending || (state.status === "failed" && !state.retryable)}>{pending ? "Confirming…" : "Staff are ready — confirm"}</button>
            <button className="renter-club__button renter-club__button--quiet" type="button" disabled={pending} onClick={() => { setConfirming(false); requestAnimationFrame(() => buttonRef.current?.focus()); }}>Not yet</button>
          </div>
        </form>
      </div>}
  </div>;
}
