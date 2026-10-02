"use client";

import { useActionState, useId } from "react";
import { evidenceHoldAction } from "./actions";
import { EVIDENCE_HOLD_REASON_LABELS, type EvidenceHold, type EvidenceHoldActionState } from "@/lib/rewards/evidence-holds-contract";

export function EvidenceHoldForm({ operation, requestId, hold }: { operation: "place" | "review" | "release"; requestId: string; hold?: EvidenceHold }) {
  const [state, action, pending] = useActionState(evidenceHoldAction, { status: "idle", message: "", requestId } satisfies EvidenceHoldActionState);
  const prefix = useId();
  const locked = pending || state.uncertain === true;
  return <form action={action} className="eh-form" aria-label={operation === "place" ? "Create an evidence hold" : `${operation === "review" ? "Review" : "Release"} hold ${hold?.caseRef}`}>
    <input type="hidden" name="operation" value={operation} />
    <input type="hidden" name="requestId" value={state.requestId} />
    {hold ? <><input type="hidden" name="memberId" value={hold.memberId} /><input type="hidden" name="evidenceId" value={hold.evidenceId} /><input type="hidden" name="holdId" value={hold.id} /></> : <div className="eh-fields-two">
      <label htmlFor={`${prefix}-member`}>Member ID<input id={`${prefix}-member`} name="memberId" type="text" required maxLength={36} readOnly={locked} spellCheck={false} autoComplete="off" placeholder="Exact member UUID" /></label>
      <label htmlFor={`${prefix}-evidence`}>Evidence ID<input id={`${prefix}-evidence`} name="evidenceId" type="text" required maxLength={36} readOnly={locked} spellCheck={false} autoComplete="off" placeholder="Exact evidence UUID" /></label>
    </div>}
    {operation === "place" && <div className="eh-fields-two">
      <label htmlFor={`${prefix}-reason`}>Reason<select id={`${prefix}-reason`} name="reason" required disabled={state.uncertain === true} defaultValue="dispute">
        {Object.entries(EVIDENCE_HOLD_REASON_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>{state.uncertain && state.submitted?.operation === "place" && <input type="hidden" name="reason" value={state.submitted.reason} />}</label>
      <label htmlFor={`${prefix}-case`}>Case reference<input id={`${prefix}-case`} name="caseRef" type="text" required maxLength={160} pattern="[A-Za-z0-9][A-Za-z0-9:._\-]*" readOnly={locked} spellCheck={false} autoComplete="off" placeholder="CASE-2026-001" aria-describedby={`${prefix}-hint`} /></label>
      <p id={`${prefix}-hint`} className="eh-help">Use an opaque reference only—no names, emails, addresses or document content.</p>
    </div>}
    {operation !== "release" && <label htmlFor={`${prefix}-review`}>Next review (UTC)<input id={`${prefix}-review`} type="datetime-local" name="reviewAt" required readOnly={locked} aria-describedby={`${prefix}-review-help`} /><span id={`${prefix}-review-help`} className="eh-help">Enter a future UTC date and time. This schedules a review; it does not expire the hold.</span></label>}
    {operation === "release" && <label className="eh-check" htmlFor={`${prefix}-confirm`}><input id={`${prefix}-confirm`} name="confirmRelease" type="checkbox" value="release" required defaultChecked={false} onClick={locked ? (event) => event.preventDefault() : undefined} />I have assessed this case and confirm this hold can be released. Other holds and retention rules still apply.</label>}
    {state.message && <p className={`eh-feedback ${state.status === "done" ? "eh-feedback-ok" : "eh-feedback-error"}`} role={state.status === "failed" ? "alert" : "status"}>{state.message}</p>}
    {state.uncertain && <p className="eh-help">The request ID is retained for a safe retry. Check the current queue before taking another action.</p>}
    <button className={`rw-button ${operation === "release" ? "eh-release-button" : ""}`} type="submit" disabled={pending || state.status === "done"}>
      {pending ? "Confirming…" : state.status === "done" ? "Confirmed" : state.uncertain ? "Retry unchanged request" : operation === "place" ? "Create hold" : operation === "review" ? "Confirm review date" : "Release this hold"}
    </button>
  </form>;
}
