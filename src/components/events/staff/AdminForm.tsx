// A staff form and the answer its server action gave.
//
// The one client component in event administration. It exists so that a refusal
// arrives BESIDE the form the administrator is still looking at, with every
// field problem listed at once — rather than as a redirect to a page that has
// forgotten what they typed, or a generic banner that says "invalid" and leaves
// them guessing which of eleven inputs it meant.
//
// It holds no authority. The action prop is a server action; the decision, the
// validation and the audit all happen on the server and again in the Events
// service. Nothing here can be bypassed by disabling JavaScript, because with
// JavaScript off the form still posts to the same action.

"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { IDLE, fieldLabel, type AdminFormState } from "@/lib/events/administration/form-state";

export function AdminForm({
  action,
  submitLabel,
  pendingLabel,
  children,
  tone = "primary",
  confirm,
  testId,
}: {
  action: (state: AdminFormState, form: FormData) => Promise<AdminFormState>;
  submitLabel: string;
  pendingLabel?: string;
  children?: React.ReactNode;
  tone?: "primary" | "ghost";
  /** What the administrator is acknowledging before an action customers will
   *  see. Rendered as a required checkbox INSIDE the form rather than as a
   *  `window.confirm`: a native dialog cannot be styled, is read
   *  inconsistently by screen readers, is dismissed silently by automation, and
   *  states the consequence somewhere the person is no longer looking. A
   *  checkbox keeps the sentence beside the button it belongs to. */
  confirm?: string;
  testId?: string;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const acknowledgeId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  // Put back what was typed after a refusal.
  //
  // React resets an uncontrolled form once its action resolves, so without this
  // a refused submission hands back an EMPTY form — and the service's careful
  // "every problem at once" validation becomes useless, because acting on it
  // means retyping everything first. Found by running the end-to-end test, not
  // by reading the code.
  //
  // The fields are server-rendered children, so they cannot be controlled from
  // here; the values are written back to the DOM instead. A file input is never
  // restored (a browser will not allow it) and the acknowledgement deliberately
  // is not either.
  useEffect(() => {
    const form = formRef.current;
    if (!form || state.status !== "error" || !state.values) return;
    for (const [name, value] of Object.entries(state.values)) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement) {
        if (field.type !== "file" && field.type !== "checkbox") field.value = value;
      } else if (field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) {
        field.value = value;
      }
    }
  }, [state]);

  return (
    <form action={formAction} data-testid={testId} ref={formRef}>
      {state.status === "error" ? (
        <div className="ev-banner ev-banner--sold" role="alert" data-testid="form-error">
          <p>
            <AlertCircle size={16} aria-hidden /> {state.message}
          </p>
          {state.fields && state.fields.length > 0 ? (
            <ul>
              {state.fields.map((problem, index) => (
                <li key={`${problem.field}-${index}`}>
                  <b>{fieldLabel(problem.field)}:</b> {problem.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {state.status === "ok" ? (
        <p className="ev-banner ev-banner--ok" role="status" data-testid="form-ok">
          <CheckCircle2 size={16} aria-hidden /> {state.message}
        </p>
      ) : null}

      {children}

      {confirm ? (
        <label className="ev-admin__confirm" htmlFor={acknowledgeId}>
          <input id={acknowledgeId} type="checkbox" name="acknowledged" value="yes" required />
          <span>{confirm}</span>
        </label>
      ) : null}

      <button
        className={tone === "ghost" ? "ev-cta ev-cta--ghost" : "ev-cta"}
        type="submit"
        disabled={pending}
      >
        {pending ? pendingLabel ?? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
