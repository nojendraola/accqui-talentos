"use client";
import { useActionState, useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { saveLoyaltyProgram } from "@/app/partners/portal/loyalty/actions";
import type { MerchantProgram, LoyaltySaveState, LoyaltyOfferOption } from "@/lib/rewards/merchant-loyalty-contract";

export function PartnerLoyaltyEditor({ partnerId, programId, previous, offerOptions }: { partnerId: string; programId: string; previous?: MerchantProgram; offerOptions: LoyaltyOfferOption[] }) {
  type ReviewFormState = LoyaltySaveState & { attempt: number };
  const [state, action, pending] = useActionState(async (previous: ReviewFormState, form: FormData): Promise<ReviewFormState> => ({
    ...await saveLoyaltyProgram(previous, form), attempt: previous.attempt + 1,
  }), { status: "idle", attempt: 0 } as ReviewFormState);
  const formId = useId(), resultRef = useRef<HTMLDivElement>(null);
  const qualifying = offerOptions.filter(o => o.status === "active" && !o.loyaltyProtected);
  const rewards = offerOptions.filter(o => o.status === "draft" || (o.status === "active" && o.loyaltyProtected));
  // Controlled values survive React's form reset after a refused or uncertain action.
  // Retrying the stored version never silently changes dates, terms or its offer pin.
  const [draft, setDraft] = useState({
    version: previous ? String(previous.version + 1) : "", enabled: previous?.enabled ? "true" : "false",
    qualifyingOfferId: qualifying.some(o => o.offerId === previous?.qualifyingOfferId) ? previous!.qualifyingOfferId : "",
    rewardOfferId: rewards.some(o => o.offerId === previous?.rewardOfferId) ? previous!.rewardOfferId : "",
    threshold: previous ? String(previous.threshold) : "", maxRewardsPerMember: previous ? String(previous.maxRewardsPerMember) : "",
    maxRewardsTotal: previous ? String(previous.maxRewardsTotal) : "", rewardValiditySeconds: previous ? String(previous.rewardValiditySeconds) : "",
    startsAt: previous?.startsAt ?? "", endsAt: previous?.endsAt ?? "", terms: previous?.terms ?? "", reviewValidUntil: "",
  });
  const control = (name: keyof typeof draft) => ({ value: draft[name], onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = event.target.value;
    setDraft(previous => ({ ...previous, [name]: value }));
  } });
  const reward = rewards.find(o => o.offerId === draft.rewardOfferId);
  useEffect(() => { if (state.status !== "idle") resultRef.current?.focus(); }, [state]);
  const numberFields = [
    ["threshold", "Qualifying benefits per reward", 1000], ["maxRewardsPerMember", "Maximum rewards per member in this version", 100],
    ["maxRewardsTotal", "Maximum rewards across all members in this version", 1_000_000], ["rewardValiditySeconds", "Earned reward validity in seconds", 31_536_000],
  ] as const;
  return <div className="merchant-loyalty__form">
    <h3>{previous ? "Create the next version" : "Create a program version"}</h3>
    <p>Enter the agreed merchant benefit and limits. These rewards do not issue points. Saving records your business review; Accqui must approve the same terms before publication.</p>
    <form key={state.attempt} action={action} className="partner-form">
      <input type="hidden" name="partnerId" value={partnerId} /><input type="hidden" name="programId" value={programId} />
      <div className="partner-form-grid">
        <label>Version<input name="version" type="number" min={1} max={2_147_483_647} {...control("version")} required disabled={pending} /></label>
        <label>Program enabled after approval<select name="enabled" {...control("enabled")} disabled={pending}><option value="false">No</option><option value="true">Yes, subject to current approval</option></select></label>
        <label>Qualifying offer<select name="qualifyingOfferId" {...control("qualifyingOfferId")} required disabled={pending}><option value="">Choose an active standard offer</option>{qualifying.map(o => <option value={o.offerId} key={o.offerId}>{o.title}</option>)}</select></label>
        <label>Reward offer<select name="rewardOfferId" {...control("rewardOfferId")} required disabled={pending}><option value="">Choose a protected reward or draft</option>{rewards.map(o => <option value={o.offerId} key={o.offerId}>{o.title}</option>)}</select></label>
        <input type="hidden" name="rewardOfferTermsDigest" value={reward?.termsDigest ?? ""} />
        {reward ? <p className="partner-form-wide">Selected reward: {reward.title}. Offer valid to {reward.validTo}. Its exact service-returned terms fingerprint will be pinned to this version.</p> : null}
        {numberFields.map(([field, label, max]) => <label key={field}>{label}<input name={field} type="number" min={1} max={max} step={1} {...control(field)} required disabled={pending} /></label>)}
        <label>Program start (UTC)<input name="startsAt" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" {...control("startsAt")} required disabled={pending} /></label>
        <label>Program end (UTC)<input name="endsAt" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" {...control("endsAt")} required disabled={pending} /></label>
        <label>Merchant review valid until (UTC)<input name="reviewValidUntil" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" {...control("reviewValidUntil")} required disabled={pending} /></label>
        <label className="partner-form-wide" htmlFor={`${formId}-terms`}>Member terms<textarea id={`${formId}-terms`} name="terms" maxLength={4000} rows={5} {...control("terms")} required disabled={pending} /><small>One paragraph. Include the actual reward, qualifying activity, availability and exclusions.</small></label>
      </div>
      <p>Only business-confirmed Club benefits qualify. Loyalty-issued benefits are excluded. Refunds or revocations block unissued rewards and further progress; account closure denies activity and redemption while preserving history. Unknown source state refuses progress.</p>
      <label className="merchant-loyalty__check"><input type="checkbox" name="limitsReviewed" value="yes" required disabled={pending} /><span>I have reviewed this business’s reward terms, dates, per-member limit, total limit and benefit capacity.</span></label>
      <button type="submit" disabled={pending || state.status === "saved" || qualifying.length === 0 || rewards.length === 0}>{pending ? "Recording review…" : "Save version and merchant review"}</button>
      {qualifying.length === 0 || rewards.length === 0 ? <p role="status">The service returned no eligible qualifying offer or reward draft. Create or review the business’s offers before submitting a program.</p> : null}
    </form>
    {state.status !== "idle" ? <div className="rent-notice" tabIndex={-1} ref={resultRef} role={state.status === "failed" ? "alert" : "status"}><p>{state.message}</p>{state.status === "saved" ? <a href={`/partners/portal/loyalty?partner=${partnerId}`}>Reload stored versions</a> : null}</div> : null}
  </div>;
}
