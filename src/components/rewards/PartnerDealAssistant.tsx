"use client";

import { AlertCircle, Check, LoaderCircle, Sparkles } from "lucide-react";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { analysePartnerDeal, savePartnerOffer, type PartnerDealAssistantState } from "@/app/partners/portal/actions";
import { PartnerCommandForm } from "./PartnerCommandForm";

const initialState: PartnerDealAssistantState = { status: "idle", code: "idle", message: "" };

function FieldSignal({ name, inferred, uncertainty }: {
  name: string;
  inferred: Set<string>;
  uncertainty?: string;
}) {
  if (uncertainty) return <small className="deal-assistant__signal deal-assistant__signal--review"><AlertCircle size={13} />Review: {uncertainty}</small>;
  if (inferred.has(name)) return <small className="deal-assistant__signal"><Sparkles size={13} />Inferred by AI — please check</small>;
  return null;
}

function value(value: string | number | null | undefined) {
  return value ?? "";
}

function termsWithEligibleDays(terms: string | null, eligibleDays: string[] | null): string {
  if (!eligibleDays?.length) return terms ?? "";
  const days = eligibleDays.map((day) => `${day[0]?.toUpperCase()}${day.slice(1)}`).join(", ");
  return [terms, `Eligible days: ${days}.`].filter(Boolean).join("\n\n");
}

export function PartnerDealAssistant({ partnerId }: { partnerId: string }) {
  const [rawDeal, setRawDeal] = useState("");
  const [state, action, pending] = useActionState(analysePartnerDeal, initialState);
  const formId = useId().replace(/:/g, "");
  const draft = state.draft;
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (state.status === "success" && state.draft) reviewHeading.current?.focus();
  }, [state]);
  const succeeded = state.status === "success";
  const failed = state.status === "error";
  const inferred = new Set(state.inferredFields ?? []);
  const uncertainties = state.uncertainFields ?? {};

  return <section className="deal-assistant" aria-labelledby={`${formId}-title`}>
    <div className="deal-assistant__heading">
      <span className="deal-assistant__icon" aria-hidden="true"><Sparkles size={22} /></span>
      <div>
        <span className="portal-kicker">AI deal assistant</span>
        <h2 id={`${formId}-title`}>Turn an agreement into a draft offer</h2>
        <p>Paste the deal exactly as you received it. Accqui will organise the details for you to review—it will never publish the offer.</p>
      </div>
    </div>

    <form action={action} className="deal-assistant__prompt">
      <input type="hidden" name="partnerId" value={partnerId} />
      <label htmlFor={`${formId}-raw`}>What did you agree with the partner?</label>
      <textarea
        id={`${formId}-raw`}
        name="rawDeal"
        value={rawDeal}
        onChange={(event) => setRawDeal(event.target.value)}
        rows={6}
        minLength={10}
        maxLength={5000}
        placeholder="For example: 20% off the full menu, Monday to Thursday, for the first 30 Accqui members each month. One use per person."
        required
        disabled={pending}
      />
      <div className="deal-assistant__prompt-footer">
        <p><AlertCircle size={15} />Do not include customer information, payment details or confidential data.</p>
        <button type="submit" disabled={pending || rawDeal.trim().length < 10}>
          {pending ? <LoaderCircle className="rewards-check-in__spinner" size={17} /> : <Sparkles size={17} />}
          {pending ? "Analysing deal…" : "Create editable draft"}
        </button>
      </div>
    </form>

    {failed ? <div className="deal-assistant__notice deal-assistant__notice--error" role="alert"><AlertCircle size={18} /><div><strong>We couldn’t prepare the draft.</strong><span>{state.message || "Check the deal details and try again."}</span></div></div> : null}

    {succeeded && draft ? <div className="deal-assistant__result">
      <div className="deal-assistant__review-head">
        <div><span className="portal-kicker">Human review required</span><h3 ref={reviewHeading} tabIndex={-1}>Check every detail before saving</h3><p role="status">Draft prepared. Check every field before saving.</p><p>Highlighted values were inferred or need clarification. Saving creates a draft only; it does not make the offer visible to customers.</p></div>
        <span className="deal-assistant__draft-badge">{Math.round(draft.confidence * 100)}% AI confidence · draft only</span>
      </div>

      {draft.warnings.length ? <div className="deal-assistant__warnings" role="status"><AlertCircle size={18} /><div><strong>Confirm before saving</strong><ul>{draft.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div></div> : null}

      <PartnerCommandForm key={state.idempotencyKey} action={savePartnerOffer} idempotencyKey={state.idempotencyKey ?? ""} className="partner-form deal-assistant__form" submitLabel="Save as draft">
        <input type="hidden" name="partnerId" value={partnerId} />
        <div className="partner-form-grid">
          <label>Offer title<input name="title" required maxLength={200} defaultValue={value(draft.title)} /><FieldSignal name="title" inferred={inferred} uncertainty={uncertainties.title} /></label>
          <label>Offer type<select name="type" defaultValue={draft.type ?? "discount"}><option value="discount">Percentage discount</option><option value="points_bonus">Points bonus</option><option value="cashback">Cashback</option><option value="gift">Gift or free item</option></select><FieldSignal name="type" inferred={inferred} uncertainty={uncertainties.type} /></label>
          <label className="partner-form-wide">Description<textarea name="description" maxLength={2000} rows={3} defaultValue={value(draft.description)} /><FieldSignal name="description" inferred={inferred} uncertainty={uncertainties.description} /></label>
          <label>Discount %<input name="discountPercent" type="number" min="1" max="100" defaultValue={value(draft.discountPercent)} /><FieldSignal name="discountPercent" inferred={inferred} uncertainty={uncertainties.discountPercent} /></label>
          <label>Bonus points<input name="pointsBonus" type="number" min="1" defaultValue={value(draft.pointsBonus)} /><FieldSignal name="pointsBonus" inferred={inferred} uncertainty={uncertainties.pointsBonus} /></label>
          <label>Cashback (pence)<input name="cashbackPence" type="number" min="1" defaultValue={value(draft.cashbackPence)} /><FieldSignal name="cashbackPence" inferred={inferred} uncertainty={uncertainties.cashbackPence} /></label>
          <label>Points cost<input type="text" value="Set separately by Accqui" disabled /><small className="deal-assistant__signal">AI and business users cannot choose the member points price.</small></label>
          <label>Valid from<input name="validFrom" type="date" required defaultValue={value(draft.validFrom)} /><FieldSignal name="validFrom" inferred={inferred} uncertainty={uncertainties.validFrom} /></label>
          <label>Valid to<input name="validTo" type="date" required defaultValue={value(draft.validTo)} /><FieldSignal name="validTo" inferred={inferred} uncertainty={uncertainties.validTo} /></label>
          <label>Maximum redemptions<input name="maxRedemptions" type="number" min="1" defaultValue={value(draft.maxRedemptions)} /><FieldSignal name="maxRedemptions" inferred={inferred} uncertainty={uncertainties.maxRedemptions} /></label>
          <label>Uses per member<input name="redemptionLimitPerMember" type="number" min="1" max="100" defaultValue={value(draft.redemptionLimitPerMember ?? 1)} /><FieldSignal name="redemptionLimitPerMember" inferred={inferred} uncertainty={uncertainties.redemptionLimitPerMember} /></label>
          <label>Voucher minutes<input name="voucherValidityMinutes" type="number" min="2" max="60" defaultValue={value(draft.voucherValidityMinutes ?? 10)} /><FieldSignal name="voucherValidityMinutes" inferred={inferred} uncertainty={uncertainties.voucherValidityMinutes} /></label>
          <label className="partner-form-wide">Terms and restrictions<textarea name="terms" maxLength={4000} rows={5} defaultValue={termsWithEligibleDays(draft.terms, draft.eligibleDays)} /><FieldSignal name="terms" inferred={inferred} uncertainty={uncertainties.terms} /></label>
        </div>
        <div className="deal-assistant__save-row">
          <p><Check size={16} />You remain responsible for confirming the offer with the partner.</p>
        </div>
      </PartnerCommandForm>
    </div> : null}
  </section>;
}
