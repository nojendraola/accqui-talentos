"use client";

import { CheckCircle2, LoaderCircle, ScanLine } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { validateRewardCode } from "@/app/partners/portal/actions";
import { initialPartnerRedemptionState, type PartnerRedemptionActionState } from "@/lib/rewards/partner-redemption-action";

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
  const [code, setCode] = useState("");
  const [location, setLocation] = useState(locations[0]?.id ?? "");
  const [state, action, pending] = useActionState(async (previous: PartnerRedemptionActionState, form: FormData) => {
    try {
      const result = await validateRewardCode(previous, form);
      if (result.ok) setCode("");
      return result;
    } catch {
      return { ok: false, code: "unavailable" as const, uncertain: true, message: "Reward acceptance is unconfirmed. Check recent validations or retry this same code and location.", idempotencyKey: previous.idempotencyKey };
    }
  }, initialPartnerRedemptionState(idempotencyKey));
  const notice = useRef<HTMLDivElement>(null);
  const locationSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    // React's action reset can restore a select's first option even though its
    // controlled value still names the submitted branch. Keep display and retry aligned.
    if (locationSelect.current) locationSelect.current.value = location;
    if (state.code !== "idle") notice.current?.focus();
  }, [state, location]);
  return <div className="partner-code-card">
    <div className="partner-code-icon">{state.ok ? <CheckCircle2 size={30} /> : <ScanLine size={30} />}</div>
    <div><span className="portal-kicker">Staff tool</span><h2>{state.ok ? "Reward accepted" : "Validate a member reward"}</h2><p>{state.ok ? "The one-use reward is now marked as redeemed." : "Enter the short-lived code shown in the renter’s Accqui wallet."}</p></div>
    <form action={action}>
      <input type="hidden" name="partnerId" value={partnerId} />
      <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
      {state.uncertain ? <><input type="hidden" name="locationId" value={location} /><input type="hidden" name="code" value={code} /></> : null}
      <label htmlFor="reward-location">Business location</label>
      <select ref={locationSelect} id="reward-location" name="locationId" value={location} onChange={event => setLocation(event.target.value)} required disabled={!enabled || pending || state.uncertain || locations.length === 0}>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select>
      <label htmlFor="reward-code">Reward code</label>
      <div><input id="reward-code" name="code" value={code} onChange={event => setCode(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ACQ-4827-XP" minLength={8} maxLength={64} disabled={!enabled || pending || state.uncertain} required /><button type="submit" disabled={!enabled || pending || locations.length === 0}>{pending ? <LoaderCircle className="rewards-check-in__spinner" size={17} /> : null}{pending ? "Validating…" : enabled ? state.uncertain ? "Retry same validation" : "Validate" : "Coming soon"}</button></div>
    </form>
    {state.code !== "idle" ? <div ref={notice} tabIndex={-1} className={`portal-notice ${state.ok ? "portal-notice--success" : "portal-notice--error"}`} role={state.ok ? "status" : "alert"}><strong>{state.message}</strong>{state.receipt ? <span>{state.receipt.offerTitle} · {state.receipt.pointsCost.toLocaleString()} points · Member {state.receipt.memberRef}</span> : null}</div> : null}
  </div>;
}
