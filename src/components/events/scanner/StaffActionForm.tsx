"use client";

import { useActionState } from "react";
import type { ActionState } from "@/app/staff/events/[eventId]/actions";

export function StaffActionForm({
  action, eventId, intent, label, hidden = {}, children, tone = "primary",
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  eventId: string;
  intent: string;
  label: string;
  hidden?: Record<string, string>;
  children?: React.ReactNode;
  tone?: "primary" | "secondary";
}) {
  const [state, formAction, pending] = useActionState(action, { ok: null, message: "" });
  return (
    <form action={formAction} className="sc-form">
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="intent" value={intent} />
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      <button type="submit" className={`sc-button sc-button--${tone}`} disabled={pending}>
        {pending ? "Working…" : label}
      </button>
      <div aria-live="polite">
        {state.ok === true ? <p className="sc-alert sc-alert--good">{state.message}</p> : null}
        {state.ok === false ? (
          <div className="sc-alert sc-alert--bad">
            <p>{state.message}</p>
            {state.blockers?.length ? (
              <ul>{state.blockers.map((b, i) => <li key={`${b.code}-${i}`}>{b.message}</li>)}</ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </form>
  );
}
