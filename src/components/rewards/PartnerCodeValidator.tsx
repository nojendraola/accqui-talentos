"use client";

import { CheckCircle2, LoaderCircle, ScanLine } from "lucide-react";
import { useActionState } from "react";
import { validateRewardCode } from "@/app/partners/portal/actions";
import { initialPartnerRedemptionState } from "@/lib/rewards/partner-redemption-action";

export function PartnerCodeValidator({
  partnerId,
  locations,
  enabled,
  idempotencyKey,
}: {
  partnerId: string;
  locations: readonly { id: string; name: string }[];
  enabled: boolean;
  idempotencyKey: string;
}) {
  const [state, action, pending] = useActionState(validateRewardCode, initialPartnerRedemptionState(idempotencyKey));
  return <div className="partner-code-card">
    <div className="partner-code-icon">{state.ok ? <CheckCircle2 size={30} /> : <ScanLine size={30} />}</div>
    <div><span className="portal-kicker">Staff tool</span><h2>{state.ok ? "Reward accepted" : "Validate a member reward"}</h2><p>{state.ok ? "The one-use reward is now marked as redeemed." : "Enter the short-lived code shown in the renter’s Accqui wallet."}</p></div>
    <form key={state.idempotencyKey} action={action}>
      <input type="hidden" name="partnerId" value={partnerId} />
      <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
      <label htmlFor="reward-location">Business location</label>
      <select id="reward-location" name="locationId" required disabled={!enabled || pending || locations.length === 0}>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select>
      <label htmlFor="reward-code">Reward code</label>
      <div><input id="reward-code" name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ACQ-4827-XP" minLength={8} maxLength={64} disabled={!enabled || pending} required /><button type="submit" disabled={!enabled || pending || locations.length === 0}>{pending ? <LoaderCircle className="rewards-check-in__spinner" size={17} /> : null}{pending ? "Validating…" : enabled ? "Validate" : "Coming soon"}</button></div>
    </form>
    {state.code !== "idle" ? <div className={`portal-notice ${state.ok ? "portal-notice--success" : "portal-notice--error"}`} role={state.ok ? "status" : "alert"}><strong>{state.message}</strong>{state.receipt ? <span>{state.receipt.offerTitle} · {state.receipt.pointsCost.toLocaleString()} points · Member {state.receipt.memberRef}</span> : null}</div> : null}
  </div>;
}
