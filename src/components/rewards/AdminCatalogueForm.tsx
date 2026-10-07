"use client";

import { startTransition, useActionState, useEffect, useId, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { adminCatalogueRetry, adminCatalogueValues, type AdminCatalogueState } from "@/lib/rewards/admin-catalogue-form";

const initial: AdminCatalogueState = { status: "idle", message: "" };

/** Manual dispatch keeps uncontrolled draft fields intact after a rejected save. */
export function AdminCatalogueForm({ save, children, className }: {
  save: (form: FormData) => Promise<AdminCatalogueState>; children: ReactNode; className?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const feedbackId = useId();
  const router = useRouter();
  const [state, dispatch, pending] = useActionState(async (previous: AdminCatalogueState, submitted: FormData) => {
    const request = previous.status === "unknown" && previous.values ? adminCatalogueRetry(previous.values) : submitted;
    const result = await save(request).catch((): AdminCatalogueState => ({
      status: "unknown", message: "The save outcome could not be confirmed. Check the business and audit trail, or retry this unchanged save.",
      idempotencyKey: String(request.get("idempotencyKey") ?? ""), values: adminCatalogueValues(request),
    }));
    // A later permission/gate refusal does not resolve an earlier lost response.
    if (previous.status === "unknown" && result.status === "failed") {
      return { ...previous, message: "The earlier outcome is still unconfirmed. " + result.message };
    }
    return result;
  }, initial);

  useEffect(() => {
    const form = formRef.current;
    if (!form || state.status === "idle") return;
    if (state.status === "done" && state.destination) { router.push(state.destination); return; }
    if (state.idempotencyKey) {
      const key = form.elements.namedItem("idempotencyKey");
      if (key instanceof HTMLInputElement) key.value = state.idempotencyKey;
    }
    for (const element of Array.from(form.elements)) {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement)) continue;
      const error = state.fieldErrors?.[element.name];
      if (error) { element.setAttribute("aria-invalid", "true"); element.setAttribute("aria-describedby", feedbackId); }
      else { element.removeAttribute("aria-invalid"); if (element.getAttribute("aria-describedby") === feedbackId) element.removeAttribute("aria-describedby"); }
    }
    const editor = form.closest("details");
    if (editor) editor.open = true;
    feedbackRef.current?.focus();
  }, [state, feedbackId, router]);

  return <form ref={formRef} action={dispatch} className={className} onSubmit={(event) => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    startTransition(() => dispatch(form));
  }}>
    {state.status !== "idle" ? <div ref={feedbackRef} id={feedbackId} tabIndex={-1} role={state.status === "pending" || state.status === "done" ? "status" : "alert"} className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      <p>{state.message}</p>
      {state.fieldErrors ? <ul className="mt-2 list-disc pl-5">{Object.entries(state.fieldErrors).map(([field, error]) => <li key={field}>{error}</li>)}</ul> : null}
    </div> : null}
    <fieldset disabled={pending || state.status === "unknown"} className="contents">{children}</fieldset>
    {state.status === "unknown" ? <button type="submit" disabled={pending} className="rw-button justify-self-start">{pending ? "Retrying…" : "Retry unchanged save"}</button> : null}
  </form>;
}
