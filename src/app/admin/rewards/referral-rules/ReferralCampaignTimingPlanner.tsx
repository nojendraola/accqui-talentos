"use client";

import { useId, useState } from "react";
import {
  TIMING_FIELD_LABELS, formatSharedGrace, timingPlannerReducer,
  type TimingField, type TimingPlannerState,
} from "./scheduling-contract";

export function ReferralCampaignTimingPlanner() {
  const id = useId();
  const [state, setState] = useState<TimingPlannerState>({
    draft: { startsAt: "", signupClosesAt: "", completionClosesAt: "" },
  });
  const observed = state.preview;
  return <section className="rw-panel rr-timing" aria-labelledby={`${id}-timing-title`}>
    <p className="rw-kicker">Local planning only · Super Admin</p>
    <h2 id={`${id}-timing-title`}>Draft campaign timing</h2>
    <p className="rw-notice" id={`${id}-local-notice`}>
      Local preview only: not saved or scheduled. This draft is held in this page&apos;s memory and is lost when you leave or reload.
      It does not enroll friends, establish qualification or authorise awards. Saving a schedule uses the separate campaign editor when that control is enabled.
    </p>
    <p className="rw-muted">Set a campaign start, a signup closing deadline and one later completion deadline for every enrolled friend.
      The shared grace period runs from signup closing to completion closing, never from an individual friend&apos;s signup.
      Points, caps and funded budget remain explicit Super Admin inputs in the existing rule editor.</p>
    <div className="rr-form" role="group" aria-label="Local campaign timing inputs" aria-describedby={`${id}-local-notice ${id}-utc-format`}>
      <p className="rw-muted" id={`${id}-utc-format`}>All timestamps are UTC. Enter YYYY-MM-DDTHH:mm:ssZ or YYYY-MM-DDTHH:mm:ss.SSSZ, including the final Z. Device timezone is never used.</p>
      <div className="rr-fields">{(Object.keys(TIMING_FIELD_LABELS) as TimingField[]).map(field => {
        const error = state.errors?.[field];
        return <label key={field} htmlFor={`${id}-${field}`}>{TIMING_FIELD_LABELS[field]}
          <input id={`${id}-${field}`} type="text" value={state.draft[field]} maxLength={24}
            autoComplete="off" spellCheck={false} aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-utc-format${error ? ` ${id}-${field}-error` : ""}`}
            onChange={event => {
              const value = event.target.value;
              setState(current => timingPlannerReducer(current, { type: "edit", field, value }));
            }} />
          {error ? <small id={`${id}-${field}-error`} className="rr-timing-error">{error}</small> : null}
        </label>;
      })}</div>
      {state.errors ? <p className="rr-feedback" role="alert">Timing preview unavailable. Correct the marked UTC timestamps and deadline order.</p> : null}
      <button className="rw-button rw-button-secondary" type="button"
        onClick={() => setState(current => timingPlannerReducer(current, { type: "preview" }))}>Preview draft timing locally</button>
    </div>
    <div aria-live="polite" aria-atomic="true">
      {observed ? <div className="rr-observation"><h3>Local timing preview · not saved or scheduled</h3>
        <dl>{(Object.keys(TIMING_FIELD_LABELS) as TimingField[]).map(field => <div key={field}>
          <dt>{TIMING_FIELD_LABELS[field]}</dt><dd><time dateTime={observed[field]}>{observed[field]}</time></dd>
        </div>)}<div><dt>Shared grace length</dt><dd>{formatSharedGrace(observed.sharedGraceMilliseconds)}</dd></div></dl>
        <p className="rw-muted">Every enrolled friend would share this same completion deadline, regardless of signup date.
          This preview does not change the saved backend rule or its qualification preview. No enrollment, funding or award authority is created.</p>
      </div> : <p className="rw-muted rr-placeholder">No current timing preview. Editing any timestamp clears the previous preview; preview again to check the changed draft.</p>}
    </div>
  </section>;
}
