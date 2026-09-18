"use client";

import { BadgeCheck, KeyRound, LoaderCircle, ShieldCheck } from "lucide-react";
import { useActionState } from "react";
import { submitVisitCheckIn } from "@/app/app/visit-actions";
import { initialVisitCheckInState } from "@/lib/rewards/visits";

export function VisitCheckInForm({ enabled, initialIdempotencyKey }: { enabled: boolean; initialIdempotencyKey: string }) {
  const [state, action, pending] = useActionState(submitVisitCheckIn, initialVisitCheckInState(initialIdempotencyKey));

  if (!enabled) {
    return (
      <section className="rewards-check-in rewards-check-in--disabled" aria-labelledby="visit-check-in-title">
        <span className="rewards-check-in__icon"><KeyRound size={23} aria-hidden /></span>
        <div>
          <span className="rewards-kicker">Verified visits</span>
          <h2 id="visit-check-in-title">Check in with a partner code</h2>
          <p>Participating businesses will show you a short-lived, one-use code. Web check-in will open after launch testing is complete.</p>
        </div>
        <span className="rewards-check-in__status"><ShieldCheck size={15} aria-hidden /> Coming soon</span>
      </section>
    );
  }

  return (
    <section className="rewards-check-in" aria-labelledby="visit-check-in-title">
      <div className="rewards-check-in__intro">
        <span className="rewards-check-in__icon"><KeyRound size={23} aria-hidden /></span>
        <div>
          <span className="rewards-kicker">Verified visits</span>
          <h2 id="visit-check-in-title">Enter the code shown by the business</h2>
          <p>Codes expire quickly and work once. Points appear only after Accqui confirms the visit.</p>
        </div>
      </div>
      <form key={state.idempotencyKey} action={action} className="rewards-check-in__form">
        <label htmlFor="visit-code">Partner check-in code</label>
        <div>
          <input
            id="visit-code"
            name="code"
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            minLength={12}
            maxLength={24}
            placeholder="A7QK-3MTX-9BRP"
            disabled={pending}
            required
          />
          <input name="idempotencyKey" type="hidden" value={state.idempotencyKey} readOnly />
          <button type="submit" disabled={pending}>
            {pending ? <LoaderCircle className="rewards-check-in__spinner" size={18} aria-hidden /> : <BadgeCheck size={18} aria-hidden />}
            {pending ? "Confirming…" : "Confirm visit"}
          </button>
        </div>
      </form>
      {state.code !== "idle" ? (
        <div className={`rewards-check-in__result ${state.ok ? "is-success" : "is-error"}`} role={state.ok ? "status" : "alert"} aria-live="polite">
          <strong>{state.message}</strong>
          {state.ok ? (
            <p>
              <b>+{state.totalPoints.toLocaleString()} points</b> added
              {state.bonusPoints > 0 ? `, including a ${state.bonusPoints.toLocaleString()}-point journey bonus` : ""}. Journey progress: {state.journey.visits} of {state.journey.target} visits.
            </p>
          ) : <p>Your balance has not changed.</p>}
        </div>
      ) : null}
    </section>
  );
}
