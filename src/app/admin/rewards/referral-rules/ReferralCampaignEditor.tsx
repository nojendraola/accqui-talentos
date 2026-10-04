"use client";
import { useId, useState, useTransition, type FormEvent } from "react";
import { createReferralCampaignVersion, pauseReferralCampaignEnrollment } from "./campaign-actions";
import { TIMING_FIELD_LABELS, previewLocalCampaignTiming, type TimingDraft } from "./scheduling-contract";
import { campaignUtc, referralCampaignVersionInput, type ReferralCampaign, type ReferralCampaignMutationResult } from "@/lib/rewards/referral-campaign-contract";

type Draft = TimingDraft & { campaignId: string; ruleVersion: string; reason: string };
function uncertain(): ReferralCampaignMutationResult {
  return { status: "error", locked: true, message: "The result is unknown. Keep the unchanged request ID and values for retry, or reload to reconcile. No award is confirmed." };
}
function PauseEnrollment({ campaign, requestId: initialRequestId, onSaved }: {
  campaign: ReferralCampaign; requestId: string; onSaved: (campaign: ReferralCampaign) => void;
}) {
  const [reason, setReason] = useState(""), [requestId, setRequestId] = useState(initialRequestId), [locked, setLocked] = useState(false);
  const [feedback, setFeedback] = useState<ReferralCampaignMutationResult>(), [pending, startTransition] = useTransition(), id = useId();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending || campaign.enrollmentPaused) return;
    if (new FormData(event.currentTarget).get("confirmPause") !== "on") return;
    const input = { campaignId: campaign.terms.campaignId, campaignVersion: campaign.terms.campaignVersion, reason };
    startTransition(async () => {
      let result; try { result = await pauseReferralCampaignEnrollment(input, requestId, true); } catch { result = uncertain(); }
      setFeedback(result);
      if (result.status === "saved") { onSaved(result.campaign); setRequestId(result.nextRequestId); setLocked(false); }
      else setLocked(current => current || result.locked);
    });
  }
  return campaign.enrollmentPaused ? <p className="rw-notice">New enrollment paused. Existing enrollments keep their saved terms.</p>
    : <form onSubmit={submit} className="rr-form" aria-label={`Pause enrollment for campaign ${campaign.terms.campaignId} version ${campaign.terms.campaignVersion}`}>
      <label htmlFor={`${id}-pause`}>Reason to pause new enrollment<input id={`${id}-pause`} required minLength={10} maxLength={500} value={reason} readOnly={pending || locked}
        onChange={event => { if (!pending && !locked) setReason(event.target.value); }} /></label>
      <label className="rr-check"><input type="checkbox" name="confirmPause" required disabled={pending} />Pause new enrollments only; keep existing completion terms.</label>
      <p className="rw-muted rr-break">Request ID: {requestId}</p>
      {feedback ? <p role={feedback.status === "error" ? "alert" : "status"}>{feedback.message}</p> : null}
      <button className="rw-button rw-button-secondary" disabled={pending}>{pending ? "Checking current authority…" : locked ? "Retry unchanged pause request" : "Pause new enrollment"}</button>
    </form>;
}
export function ReferralCampaignEditor({ campaigns: initialCampaigns, requestId: initialRequestId, campaignId: initialCampaignId,
  pauseRequestIds }: { campaigns: ReferralCampaign[]; requestId: string; campaignId: string; pauseRequestIds: Record<string, string> }) {
  const [campaigns, setCampaigns] = useState(initialCampaigns), [requestId, setRequestId] = useState(initialRequestId);
  const [draft, setDraft] = useState<Draft>({ campaignId: initialCampaignId, ruleVersion: "", startsAt: "", signupClosesAt: "", completionClosesAt: "", reason: "" });
  const [feedback, setFeedback] = useState<ReferralCampaignMutationResult>(), [locked, setLocked] = useState(false), [pending, startTransition] = useTransition(), id = useId();
  const [pauseIds, setPauseIds] = useState(pauseRequestIds);
  function replace(saved: ReferralCampaign) {
    setCampaigns(items => [saved, ...items.filter(item => item.terms.campaignId !== saved.terms.campaignId || item.terms.campaignVersion !== saved.terms.campaignVersion)]);
  }
  function edit(key: keyof Draft, value: string) { if (!pending && !locked) { setDraft(current => ({ ...current, [key]: value })); setFeedback(undefined); } }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    let input;
    try {
      const timing = previewLocalCampaignTiming({ startsAt: draft.startsAt, signupClosesAt: draft.signupClosesAt, completionClosesAt: draft.completionClosesAt });
      if (timing.status !== "preview" || !/^[1-9]\d{0,9}$/.test(draft.ruleVersion) || new FormData(event.currentTarget).get("confirmCampaign") !== "on") throw new Error();
      input = referralCampaignVersionInput.parse({ campaignId: draft.campaignId, ruleVersion: Number(draft.ruleVersion), startsAt: timing.preview.startsAt,
        signupClosesAt: timing.preview.signupClosesAt, completionClosesAt: timing.preview.completionClosesAt, reason: draft.reason });
    } catch { setFeedback({ status: "error", locked: false, message: "Use a campaign UUID, a saved enabled rule version, strictly ordered UTC deadlines and a plain-text reason of 10–500 characters." }); return; }
    startTransition(async () => {
      let result; try { result = await createReferralCampaignVersion(input, requestId, true); } catch { result = uncertain(); }
      setFeedback(result);
      if (result.status === "saved") {
        replace(result.campaign); setRequestId(result.nextRequestId); setLocked(false);
        setDraft(current => ({ ...current, reason: "" }));
        // Pause and future save each receive a separate fresh idempotency ID;
        // no pause is called automatically after a successful schedule save.
        setPauseIds(current => ({ ...current, [`${result.campaign.terms.campaignId}:${result.campaign.terms.campaignVersion}`]: result.pauseRequestId }));
      } else {
        // A later pre-dispatch refusal cannot reconcile an earlier unknown write.
        setLocked(current => current || result.locked);
      }
    });
  }
  return <section className="rw-panel rr-timing" aria-labelledby={`${id}-heading`}>
    <p className="rw-kicker">Saved referral campaigns</p><h2 id={`${id}-heading`}>One campaign. One shared final deadline.</h2>
    <p className="rw-muted">Record durable terms using an existing enabled rule version. Friends join before signup closes, then finish before the same extended completion deadline. Publishing a schedule does not fund or activate awards.</p>
    {feedback ? <p className="rr-feedback" role={feedback.status === "error" ? "alert" : "status"}>{feedback.message}</p> : null}
    <form key={requestId} onSubmit={submit} className="rr-form" aria-label="Save referral campaign terms">
      <div className="rr-fields">
        <label htmlFor={`${id}-campaign`}>Campaign UUID<input id={`${id}-campaign`} required maxLength={36} value={draft.campaignId} readOnly={pending || locked} autoComplete="off" spellCheck={false} onChange={event => edit("campaignId", event.target.value)} />
          <small className="rw-muted">Keep the same UUID to create a later version. Existing enrollments are not rewritten.</small></label>
        <label htmlFor={`${id}-rule`}>Existing enabled rule version<input id={`${id}-rule`} required inputMode="numeric" maxLength={10} value={draft.ruleVersion} readOnly={pending || locked} onChange={event => edit("ruleVersion", event.target.value)} /></label>
        {(Object.keys(TIMING_FIELD_LABELS) as (keyof TimingDraft)[]).map(key => <label key={key} htmlFor={`${id}-${key}`}>{TIMING_FIELD_LABELS[key]}<input id={`${id}-${key}`} required maxLength={24} value={draft[key]} readOnly={pending || locked} autoComplete="off" spellCheck={false}
          onChange={event => edit(key, event.target.value)} /><small className="rw-muted">YYYY-MM-DDTHH:mm:ssZ (UTC). No signup-relative grace.</small></label>)}
      </div>
      <label htmlFor={`${id}-reason`}>Reason for these terms<input id={`${id}-reason`} required minLength={10} maxLength={500} value={draft.reason} readOnly={pending || locked} onChange={event => edit("reason", event.target.value)} /></label>
      <label className="rr-check"><input name="confirmCampaign" type="checkbox" required disabled={pending} />Save these exact deadlines and pinned rule. This is not funding or award approval.</label>
      <p className="rw-muted rr-break">Request ID: {requestId}</p>
      {locked ? <p className="rw-notice">Submitted values are locked after an uncertain response. Retry unchanged or reload; do not create a different intent until reconciled.</p> : null}
      <button className="rw-button" disabled={pending}>{pending ? "Checking current authority…" : locked ? "Retry unchanged campaign request" : "Save campaign terms"}</button>
    </form>
    <div className="rr-observation"><h3>Recorded campaign versions</h3>
      {campaigns.length === 0 ? <p className="rw-muted">No saved campaigns. This is not an active referral offer.</p> : campaigns.map(campaign => {
        const terms = campaign.terms, key = `${terms.campaignId}:${terms.campaignVersion}`;
        return <section key={key} className="rr-observation"><h3 className="rr-break">Campaign {terms.campaignId} · version {terms.campaignVersion}</h3>
          <dl>{Object.entries({ "Pinned rule": terms.ruleVersion, "Starts": campaignUtc(terms.startsAt), "Signup closes": campaignUtc(terms.signupClosesAt),
            "Shared completion closes": campaignUtc(terms.completionClosesAt), "Source member points": terms.rules.sourcePoints, "Referred member points": terms.rules.referredPoints,
            "Monthly award cap": terms.rules.monthlyAwardCap, "Monthly points cap": terms.rules.monthlyPointsCap,
            "Funding ceiling (not a funded balance)": terms.rules.fundingCeilingPoints }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <p className="rw-muted">Qualification requires verified rent and a business-confirmed redemption. Independent approval, person-risk checks, funding and caps still apply. A completion extension does not extend funding or approval expiry.</p>
          {pauseIds[key] ? <PauseEnrollment campaign={campaign} requestId={pauseIds[key]} onSaved={replace} /> : <p className="rw-muted">Reload to obtain a new pause request ID.</p>}
        </section>;
      })}</div>
  </section>;
}
