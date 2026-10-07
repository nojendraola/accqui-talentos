"use client";

import { useActionState, useState } from "react";
import { adminCommandAction, type AdminCommandState } from "@/app/admin/rewards/operations-actions";

export function AdminCommandButton({
  type, resourceId, label, needsReason, disabled, idempotencyKey, tone = "default",
}: {
  type: string;
  resourceId: string;
  label: string;
  needsReason: boolean;
  disabled?: boolean;
  idempotencyKey: string;
  tone?: "default" | "danger";
}) {
  const [state, action, pending] = useActionState<AdminCommandState, FormData>(adminCommandAction, { status: "idle", message: "", idempotencyKey });
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const base = tone === "danger"
    ? "border-red-200 text-red-700 hover:bg-red-50"
    : "border-[var(--brand-navy)]/15 text-[var(--brand-navy)] hover:bg-slate-50";
  return (
    <div className="grid gap-2">
      {!open ? (
        <button type="button" disabled={disabled || pending} onClick={() => setOpen(true)} className={`min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${base}`}>{label}</button>
      ) : (
        <form action={action} className="grid gap-2 rounded-lg border border-slate-200 p-3">
          <input type="hidden" name="type" value={type} />
          <input type="hidden" name="resourceId" value={resourceId} />
          <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
          {needsReason ? (
            <label className="grid gap-1 text-xs font-semibold">Reason (kept in the audit trail)
              <textarea name="reason" required minLength={3} maxLength={1000} rows={2} value={reason} onChange={(event) => setReason(event.target.value)} readOnly={pending || state.status === "unknown"} className="rounded-md border border-slate-300 p-2 text-sm font-normal" />
            </label>
          ) : null}
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className={`min-h-11 rounded-lg border px-3 text-sm font-semibold ${base}`}>{pending ? "Working…" : state.status === "unknown" ? "Retry unchanged request" : `Confirm: ${label.toLowerCase()}`}</button>
            <button type="button" disabled={pending} onClick={() => setOpen(false)} className="min-h-11 rounded-lg px-3 text-sm">Cancel</button>
          </div>
        </form>
      )}
      {state.status !== "idle" ? <p role={state.status === "failed" || state.status === "unknown" ? "alert" : "status"} className={`text-xs ${state.status === "failed" || state.status === "unknown" ? "text-red-700" : "text-emerald-700"}`}>{state.message}</p> : null}
    </div>
  );
}
