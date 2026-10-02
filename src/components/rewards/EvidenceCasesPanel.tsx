"use client";
import { useActionState, useId, useState } from "react";
import Link from "next/link";
import type { CaseActionState, CaseMutation } from "@/lib/rewards/evidence-cases-contract";

export type CaseField = { name: string; label: string; initial?: string; options?: { value: string; label: string }[]; explanation?: boolean; hint?: string };
export type EvidenceCasesPanelProps = {
  title: string; description: string; submitLabel: string; operation: CaseMutation["operation"]; requestId: string;
  fixed: Record<string, string>; fields: CaseField[]; action: (previous: unknown, form: FormData) => Promise<CaseActionState>;
};
/** Contains no credentials, storage paths, uploads, persistence or analytics. */
export function EvidenceCasesPanel({ title, description, submitLabel, operation, requestId, fixed, fields, action }: EvidenceCasesPanelProps) {
  const [state, formAction, pending] = useActionState(action, { status: "idle", message: "", requestId } satisfies CaseActionState);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((field) => [field.name, field.initial ?? field.options?.[0]?.value ?? ""])));
  const instance = useId(), locked = pending || state.uncertain === true || state.status === "done";
  const submitted = state.uncertain && state.submitted ? state.submitted as unknown as Record<string, unknown> : undefined;
  return <section className="rw-case-panel">
    <h2 id={`${instance}-title`}>{title}</h2><p className="rw-case-muted">{description}</p>
    {/* React resets native forms after any resolved action, including failures.
        Keep the displayed selection aligned with the submitted retry snapshot. */}
    <form action={formAction} onReset={(event) => event.preventDefault()} aria-labelledby={`${instance}-title`} aria-busy={pending} className="rw-case-form">
      <input type="hidden" name="operation" value={operation} /><input type="hidden" name="requestId" value={state.requestId} />
      {Object.entries(fixed).map(([name, value]) => <input type="hidden" key={name} name={name} value={String(submitted?.[name] ?? value)} />)}
      {fields.map((field) => {
        const id = `${instance}-${field.name}`, value = String(submitted?.[field.name] ?? values[field.name] ?? "");
        const update = (next: string) => setValues((old) => ({ ...old, [field.name]: next }));
        return <div className="rw-case-field" key={field.name}><label htmlFor={id}>{field.label}</label>
          {field.options ? <><select id={id} name={field.name} required disabled={locked} value={value} ref={(element) => {
            // Native form resets use defaultSelected, not the controlled value.
            // Pin that default to the displayed/submitted snapshot on commit.
            if (element) for (const option of element.options) option.defaultSelected = option.value === value;
          }} aria-describedby={field.hint ? `${id}-hint` : undefined} onChange={(event) => update(event.target.value)}>
            {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>{locked && <input type="hidden" name={field.name} value={value} />}</>
            : field.explanation ? <textarea id={id} name={field.name} required minLength={10} maxLength={1000} rows={4} readOnly={locked} value={value} aria-describedby={`${id}-hint`} onChange={(event) => update(event.target.value)} />
            : <input id={id} name={field.name} required minLength={36} maxLength={36} pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}" autoComplete="off" spellCheck={false} readOnly={locked} value={value} aria-describedby={field.hint ? `${id}-hint` : undefined} onChange={(event) => update(event.target.value)} />}
          {(field.hint || field.explanation) && <small id={`${id}-hint`}>{field.hint ?? "10–1,000 characters in one paragraph. No documents, URLs, markup or storage paths; avoid unnecessary personal details."}</small>}
        </div>;
      })}
      <p className="rw-case-status" role={state.status === "failed" ? "alert" : "status"} aria-live="polite">{pending ? "Submitting. Please wait for confirmation…" : state.message}</p>
      {state.uncertain && <p className="rw-case-notice">Outcome unknown. Your request ID and fields are held unchanged for a safe retry. Reconcile the case before opening a new request.</p>}
      <div className="rw-case-actions"><button className="rw-case-button" type="submit" disabled={pending || state.status === "done"}>{pending ? "Submitting…" : state.status === "done" ? "Confirmed" : state.uncertain ? "Retry unchanged request" : submitLabel}</button>
        {state.caseLink && <Link className="rw-case-link" href={state.caseLink} prefetch={false}>View confirmed case</Link>}</div>
    </form>
  </section>;
}
