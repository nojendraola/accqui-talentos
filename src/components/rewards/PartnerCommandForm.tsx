"use client";

import { useActionState, useEffect, useId, useRef, type ReactNode } from "react";
import { initialPartnerFormState, type PartnerFormState } from "@/app/partners/portal/form-state";

export function PartnerCommandForm({ action, idempotencyKey, children, className, submitLabel }: {
  action: (previous: PartnerFormState, form: FormData) => Promise<PartnerFormState>;
  idempotencyKey: string;
  children: ReactNode;
  className?: string;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(async (previous: PartnerFormState, data: FormData): Promise<PartnerFormState> => {
    try { return await action(previous, data); } catch {
      // A failed action response may follow a completed save. Retain the same
      // operation and submitted payload rather than starting a second command.
      const names = [...new Set(Array.from(data.keys()))].filter(name => name !== "idempotencyKey" && !name.startsWith("$ACTION_"));
      const values = Object.fromEntries(names.map(name => [name, data.getAll(name).filter((value): value is string => typeof value === "string")]));
      for (const control of Array.from(form.current?.elements ?? [])) {
        if (control instanceof HTMLInputElement && control.type === "checkbox" && !values[control.name]) values[control.name] = [];
      }
      return { status: "error", message: "We couldn’t confirm whether this change was saved. Retry this same change or check the saved record.", idempotencyKey: previous.idempotencyKey, values, fieldErrors: {}, uncertain: true, code: "unavailable" };
    }
  }, initialPartnerFormState(idempotencyKey));
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const errorId = useId();
  useEffect(() => {
    if (state.status === "idle" || !form.current) return;
    // React resets uncontrolled fields after a resolved action, including rejected
    // saves. Restore only the submitted display fields, never credentials or URLs.
    for (const [name, values] of Object.entries(state.values)) {
      const controls = Array.from(form.current.elements).filter((item): item is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
        (item instanceof HTMLInputElement || item instanceof HTMLSelectElement || item instanceof HTMLTextAreaElement) && item.name === name && item.type !== "hidden");
      controls.forEach((control, index) => {
        if (control instanceof HTMLInputElement && control.type === "checkbox") control.checked = values.includes("on");
        else control.value = values[index] ?? "";
        if (state.fieldErrors[name]) {
          control.setAttribute("aria-invalid", "true");
          control.setAttribute("aria-describedby", `${errorId}-${name}`);
        } else {
          control.removeAttribute("aria-invalid");
          control.removeAttribute("aria-describedby");
        }
      });
    }
    const editor = form.current.closest("details");
    if (editor) editor.open = true;
    summary.current?.focus();
  }, [state, errorId]);
  return <form ref={form} action={formAction} className={className} aria-busy={pending}>
    <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
    {state.uncertain ? Object.entries(state.values).flatMap(([name, values]) => values.map((value, index) =>
      <input key={`${name}-${index}`} type="hidden" name={name} value={value} />)) : null}
    {state.status !== "idle" ? <div ref={summary} className={`portal-notice ${state.status === "error" ? "portal-notice--error" : "portal-notice--success"}`} role={state.status === "error" ? "alert" : "status"} tabIndex={-1}>
      <strong>{state.message}</strong>
      {Object.entries(state.fieldErrors).map(([name, message]) => <p key={name} id={`${errorId}-${name}`}>{message}</p>)}
    </div> : null}
    <fieldset disabled={pending || state.uncertain} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>{children}</fieldset>
    <button type="submit" disabled={pending}>{pending ? "Saving…" : state.uncertain ? "Retry the same change" : submitLabel}</button>
    {state.uncertain ? <p>Keep this editor open to retain the operation reference. Check the saved record before starting another change.</p> : null}
  </form>;
}
