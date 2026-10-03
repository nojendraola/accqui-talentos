"use client";
import { useId, useReducer, useTransition, type FormEvent } from "react";
import { ReferralCampaignTimingPlanner } from "./ReferralCampaignTimingPlanner";
import { createReferralRuleVersion, previewReferralQualification } from "./actions";
import { BLOCKING_LABELS, RULE_FIELD_LABELS, draftFromRules, inputFromDraft, referralEditorReducer, referralPair,
  type ReferralRules, type RuleVersionResult, type RulePreviewResult, type EditorState } from "./contract";

export function ReferralRulesWorkspace({ rules, requestId }: { rules: ReferralRules; requestId: string }) {
  const [editor, update] = useReducer(referralEditorReducer, { rules, requestId, draft: draftFromRules(rules), pair: { sourceMemberId: "", referredMemberId: "" }, revision: 0, locked: false } satisfies EditorState);
  const [pending, startTransition] = useTransition(); const id = useId(); const locked = pending || editor.locked;
  function version(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    let input;
    try { input = inputFromDraft(editor.draft); if (new FormData(event.currentTarget).get("confirmVersion") !== "on") throw new Error(); }
    catch { update({ type: "invalid" }); return; }
    const revision = editor.revision; update({ type: "begin" });
    startTransition(async () => {
      let result: RuleVersionResult;
      try { result = await createReferralRuleVersion(input, editor.requestId, true); }
      catch { result = { status: "error", locked: true, message: "The result is unknown. Retry these unchanged values with this request ID or reload to reconcile the saved rule." }; }
      update({ type: "version", revision, result });
    });
  }
  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (locked) return;
    const pair = referralPair.safeParse(editor.pair); if (!pair.success) { update({ type: "invalid" }); return; }
    const revision = editor.revision; update({ type: "begin" });
    startTransition(async () => {
      let result: RulePreviewResult;
      try { result = await previewReferralQualification(pair.data); }
      catch { result = { status: "error", message: "The preview is unavailable. No points were awarded." }; }
      update({ type: "preview", revision, result });
    });
  }
  const observed = editor.preview;
  return <div className="rr-workspace">
    <p className="rw-notice" role="status">Configuration and qualification preview only. The award engine is unavailable. Saving a version does not award points, activate an executor or fund a budget.</p>
    {editor.feedback ? <p className="rr-feedback" role={editor.feedback.error ? "alert" : "status"}>{editor.feedback.message}</p> : null}
    <div className="rr-grid">
      <section className="rw-panel" aria-labelledby={`${id}-version`}><p className="rw-kicker">Immutable configuration</p><h2 id={`${id}-version`}>Record a rule version</h2>
        <p className="rw-muted">Loaded version {editor.rules.version} · effective {editor.rules.effectiveAt}. This is saved configuration, not award approval. Blank amounts and funding references mean not decided—not zero.</p>
        <form key={editor.requestId} onSubmit={version} className="rr-form" aria-label="Record referral rule version">
          <label className="rr-check"><input type="checkbox" checked={editor.draft.enabled} disabled={locked}
            onChange={event => update({ type: "rule", key: "enabled", value: event.target.checked })} />Record this configuration as enabled (not awards)</label>
          <div className="rr-fields">{Object.entries(RULE_FIELD_LABELS).map(([name, label]) => {
            const key = name as keyof typeof RULE_FIELD_LABELS;
            return <label key={key} htmlFor={`${id}-${key}`}>{label}<input id={`${id}-${key}`} name={key} value={editor.draft[key]} readOnly={locked}
              maxLength={key === "campaignFundId" ? 36 : key === "fundingCeilingPoints" ? 19 : 10} inputMode={key === "campaignFundId" ? "text" : "numeric"}
              autoComplete="off" spellCheck={false} onChange={event => update({ type: "rule", key, value: event.target.value })} />
              <small className="rw-muted">{editor.rules[key] === null ? "Saved: not decided" : `Saved: ${editor.rules[key]}`}</small></label>;
          })}</div>
          <label htmlFor={`${id}-reason`}>Reason for this version<input id={`${id}-reason`} name="reason" value={editor.draft.reason} required minLength={10} maxLength={500} readOnly={locked}
            onChange={event => update({ type: "rule", key: "reason", value: event.target.value })} /><small className="rw-muted">10–500 characters, plain text, no leading/trailing spaces or line breaks.</small></label>
          <label className="rr-check"><input key={editor.revision} type="checkbox" name="confirmVersion" required disabled={pending} />I confirm these exact values should be recorded as a new configuration version. No award is authorised.</label>
          <p className="rw-muted rr-break">Request ID: {editor.requestId}</p>
          {editor.locked ? <p className="rw-muted" role="status">Submitted values are locked. Retry only this unchanged request or reload to reconcile; do not generate a fresh ID for an uncertain write.</p> : null}
          <button className="rw-button" type="submit" disabled={pending}>{pending ? "Checking current authority…" : editor.locked ? "Retry unchanged version request" : "Record configuration version"}</button>
        </form>
      </section>
      <section className="rw-panel" aria-labelledby={`${id}-preview`}><p className="rw-kicker">Read-only qualification</p><h2 id={`${id}-preview`}>Preview an exact referral pair</h2>
        <p className="rw-muted">Uses the current saved backend rule, not unsaved draft values. Exact existing member UUIDs only—no email lookup or identity assertions.</p>
        <form onSubmit={preview} className="rr-form" aria-label="Preview referral qualification">
          {(["sourceMemberId", "referredMemberId"] as const).map(key => <label key={key} htmlFor={`${id}-${key}`}>{key === "sourceMemberId" ? "Source member UUID" : "Referred member UUID"}
            <input id={`${id}-${key}`} name={key} value={editor.pair[key]} required maxLength={36} readOnly={locked} autoComplete="off" spellCheck={false}
              onChange={event => update({ type: "pair", key, value: event.target.value })} /></label>)}
          <button className="rw-button rw-button-secondary" type="submit" disabled={locked}>Preview qualification only</button>
        </form>
        {observed ? <div className="rr-observation"><h3>Observed qualification · version {observed.rules.version}</h3><p className="rw-muted">Evaluated {observed.evaluatedAt}. These are observations, not entitlements.</p>
          <dl>{Object.entries({ "Exact attribution": observed.qualification.attributed, "Distinct account identities": observed.qualification.distinctIdentity,
            "Verified rent evidence": observed.qualification.verifiedRent, "Business honour evidence": observed.qualification.businessHonoured,
            "Qualification met": observed.qualification.qualified }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ? "Observed" : "Not met"}</dd></div>)}</dl>
          <p className="rw-muted">Distinct account identities do not prove different natural persons. Evidence is lifetime qualification, not a new-customer or post-invitation check.</p>
          <h3>Funding observation—not a reservation</h3><dl>
            <div><dt>Assessment</dt><dd>{observed.funding.assessment === "observed_capacity" ? "Observed capacity only" : observed.funding.assessment === "unconfigured" ? "Not configured" : "Unavailable"}</dd></div>
            <div><dt>Available pool points</dt><dd>{observed.funding.availablePoints ?? "Unknown / not configured"}</dd></div>
            <div><dt>Remaining ceiling points</dt><dd>{observed.funding.remainingCeilingPoints ?? "Unknown / not configured"}</dd></div>
          </dl><p className="rw-notice">Award permission: unavailable. Cap accounting and exactly-once execution: unavailable. No points were awarded.</p>
          <ul>{observed.blockingReasons.map(reason => <li key={reason}>{BLOCKING_LABELS[reason]}</li>)}</ul>
        </div> : <p className="rw-muted rr-placeholder">No current preview. Editing either pair or rule draft clears the previous observation.</p>}
      </section>
    </div>
    <ReferralCampaignTimingPlanner />
  </div>;
}
