"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { reserveOffer } from "@/app/app/redemption-actions";
import { initialReserveState } from "@/lib/rewards/redemption-action";

export function ConfirmRedemption({
  offerId,
  quoteToken,
  idempotencyKey,
  pointsCost,
  availablePoints,
  canAfford,
  title,
  partnerName,
}: {
  offerId: string;
  quoteToken: string;
  idempotencyKey: string;
  pointsCost: number;
  availablePoints: number;
  canAfford: boolean;
  title: string;
  partnerName: string;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(reserveOffer, initialReserveState(idempotencyKey));
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLDivElement | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);
  const openRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => { if (confirming) confirmRef.current?.focus(); }, [confirming]);
  useEffect(() => {
    if (state.status !== "failed") return;
    alertRef.current?.focus();
    if (state.refreshQuote) router.refresh();
  }, [state, router]);

  if (!canAfford) {
    return (
      <div className="redeem-panel">
        <p className="redeem-panel__short">You need <strong>{pointsCost.toLocaleString("en-GB")} points</strong> for this reward and have {availablePoints.toLocaleString("en-GB")} available.</p>
        <Link className="rent-button" href="/app/rent">Earn points with rent</Link>
      </div>
    );
  }

  return (
    <div className="redeem-panel">
      {state.status === "failed" ? (
        <div className="rent-notice rent-notice--error" role="alert" tabIndex={-1} ref={alertRef}>
          <p>{state.message}</p>
        </div>
      ) : null}
      {!confirming ? (
        <button ref={openRef} type="button" className="rent-button" onClick={() => setConfirming(true)}>
          <ShieldCheck size={16} aria-hidden /> Use {pointsCost.toLocaleString("en-GB")} points
        </button>
      ) : (
        <div className="redeem-confirm" role="group" aria-labelledby="redeem-confirm-title" tabIndex={-1} ref={confirmRef}>
          <h3 id="redeem-confirm-title">Use {pointsCost.toLocaleString("en-GB")} points on {title}?</h3>
          <p>Your points are held for this voucher at {partnerName}. Show the code at the business when you’re ready to use it. If you don’t use it before it expires, the points go back to your balance.</p>
          <form action={action}>
            <input type="hidden" name="offerId" value={offerId} />
            <input type="hidden" name="quoteToken" value={quoteToken} />
            <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
            <div className="rent-result__actions">
              <button type="submit" className="rent-button" disabled={pending}>
                {pending ? <LoaderCircle className="rewards-check-in__spinner" size={16} aria-hidden /> : null}
                {pending ? "Reserving…" : "Confirm and reserve"}
              </button>
              <button type="button" className="rent-button rent-button--quiet" disabled={pending} onClick={() => { setConfirming(false); requestAnimationFrame(() => openRef.current?.focus()); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
