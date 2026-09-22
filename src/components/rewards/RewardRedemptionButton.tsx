"use client";

import { CheckCircle2, LoaderCircle, ShieldCheck } from "lucide-react";
import { useActionState } from "react";
import { redeemMemberOffer } from "@/app/app/redemption-actions";
import { initialRedemptionState } from "@/lib/rewards/redemption-action";

export function RewardRedemptionButton({
  offerId,
  enabled,
  affordable,
  idempotencyKey,
}: {
  offerId: string;
  enabled: boolean;
  affordable: boolean;
  idempotencyKey: string;
}) {
  const [state, action, pending] = useActionState(redeemMemberOffer, initialRedemptionState(idempotencyKey));
  return (
    <div className="rewards-redemption">
      <form action={action} key={state.idempotencyKey}>
        <input type="hidden" name="offerId" value={offerId} />
        <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
        <button type="submit" disabled={!enabled || !affordable || pending}>
          {pending ? <LoaderCircle className="rewards-check-in__spinner" size={16} aria-hidden /> : <ShieldCheck size={16} aria-hidden />}
          {!enabled ? "Coming soon" : !affordable ? "More points needed" : pending ? "Preparing…" : "Use points"}
        </button>
      </form>
      {state.code !== "idle" ? <div className={state.ok ? "rewards-voucher is-success" : "rewards-voucher is-error"} role={state.ok ? "status" : "alert"}>
        {state.ok && state.voucher ? <>
          <CheckCircle2 size={20} aria-hidden />
          <strong>{state.voucher.title}</strong>
          <span>{state.voucher.partnerName} · {state.voucher.pointsCost.toLocaleString()} points</span>
          <code>{state.voucher.code}</code>
          <small>Expires {new Date(state.voucher.expiresAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}. This code is shown once—keep this page open.</small>
        </> : <span>{state.message}</span>}
      </div> : null}
    </div>
  );
}
