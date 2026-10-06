"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { recordLoyaltySource } from "@/app/partners/portal/loyalty/actions";
import { loyaltyWhen, type LoyaltySaveState, type LoyaltySource } from "@/lib/rewards/merchant-loyalty-contract";

function SourceDecision({ partnerId, source }: { partnerId: string; source: LoyaltySource }) {
  // A fresh form after each reply avoids native select reset changing an explicit
  // retry decision. The acknowledgement resets, so each attempt needs review.
  type SourceFormState = LoyaltySaveState & { attempt: number };
  const [state, action, pending] = useActionState(async (previous: SourceFormState, form: FormData): Promise<SourceFormState> => ({
    ...await recordLoyaltySource(previous, form), attempt: previous.attempt + 1,
  }), { status: "idle", attempt: 0 } as SourceFormState);
  const [decision, setDecision] = useState("");
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state.status !== "idle") resultRef.current?.focus(); }, [state]);
  return <div className="merchant-loyalty__form">
    <form key={state.attempt} action={action} className="partner-form">
      <input type="hidden" name="partnerId" value={partnerId} /><input type="hidden" name="sourceEventId" value={source.sourceEventId} />
      <label>Source decision<select name="state" value={decision} onChange={event => setDecision(event.target.value)} required disabled={pending || state.status === "saved"}>
        <option value="">Choose after checking the benefit</option>
        <option value="valid">Confirm qualifying activity remains valid</option>
        <option value="refunded">Record refunded activity</option><option value="revoked">Revoke qualifying activity</option>
      </select></label>
      <p>Refund and revocation decisions are terminal. They block unissued rewards and further stamps; already issued benefits are not silently undone.</p>
      <label className="merchant-loyalty__check"><input name="activityReviewed" type="checkbox" value="yes" required disabled={pending || state.status === "saved"} /><span>I checked this recorded benefit and am authorised to record this decision for this business.</span></label>
      <button type="submit" disabled={pending || !decision || state.status === "saved"}>{pending ? "Recording decision…" : "Record source decision"}</button>
    </form>
    {state.status !== "idle" ? <div className="rent-notice" ref={resultRef} tabIndex={-1} role={state.status === "failed" ? "alert" : "status"}><p>{state.message}</p><a href={`/partners/portal/loyalty?partner=${partnerId}`}>Reload recorded source history</a></div> : null}
  </div>;
}

export function PartnerLoyaltySources({ partnerId, sources, canEdit }: { partnerId: string; sources: LoyaltySource[]; canEdit: boolean }) {
  return <section aria-label="Qualifying activity history" className="merchant-loyalty__policies">
    <h2>Qualifying activity history</h2>
    <p>The latest 100 non-loyalty benefits reported honoured by this business. These are not verified purchases, payments or sales. Unknown source state does not create progress. Valid decisions qualify only when the member, program and current approvals also meet the service’s checks.</p>
    {sources.length === 0 ? <p>No recorded source benefits returned for this business.</p> : sources.map(source => <article key={source.sourceEventId}>
      <h3>Benefit reported honoured <time dateTime={source.honouredAt}>{loyaltyWhen(source.honouredAt)}</time></h3>
      <p>Recorded source state: {source.state}. Decision revision: {source.revision}.</p>
      <details><summary>Recorded benefit references</summary><p>Member reference: {source.membershipReference}</p><p>Offer reference: {source.offerId}</p><p>Benefit reference: {source.redemptionId}</p><p>Source event: {source.sourceEventId}</p></details>
      {["refunded", "revoked"].includes(source.state) ? <p>This source decision is terminal and cannot be restored.</p>
        : canEdit ? <SourceDecision partnerId={partnerId} source={source} /> : <p>Owner or manager access is required to record a source decision.</p>}
    </article>)}
  </section>;
}
