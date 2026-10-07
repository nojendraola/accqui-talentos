"use client";

import { useActionState, useState } from "react";
import {
  updateRentEarningRuleAction,
  type RentEarningRuleState,
} from "@/app/admin/rewards/rent-earning-rules-actions";

export function RentEarningRuleForm({
  pointsPerPound,
  monthlyMaxPoints,
  idempotencyKey,
}: {
  pointsPerPound: number;
  monthlyMaxPoints: number;
  idempotencyKey: string;
}) {
  const initial: RentEarningRuleState = { status: "idle", message: "", idempotencyKey };
  const [state, action, pending] = useActionState(updateRentEarningRuleAction, initial);
  const [rate, setRate] = useState(String(pointsPerPound));
  const [maximum, setMaximum] = useState(String(monthlyMaxPoints));
  const [reason, setReason] = useState("");
  const locked = pending || state.status === "unknown";

  return (
    <form action={action} className="mt-6 grid gap-5" aria-label="Rent earning rules">
      <input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="grid gap-2 text-sm font-semibold">
          Points per £1 of verified rent
          <input
            name="pointsPerPound"
            type="number"
            inputMode="numeric"
            required
            min={1}
            max={10}
            step={1}
            value={rate}
            onChange={(event) => setRate(event.target.value)}
            readOnly={locked}
            className="min-h-12 rounded-xl border border-slate-300 bg-white px-4 text-base font-normal shadow-sm"
          />
          <span className="text-xs font-normal text-[var(--brand-gray-admin)]">Whole number from 1 to 10.</span>
        </label>
        <label className="grid gap-2 text-sm font-semibold">
          Maximum points per renter each rent month
          <input
            name="monthlyMaxPoints"
            type="number"
            inputMode="numeric"
            required
            min={100}
            max={3000}
            step={1}
            value={maximum}
            onChange={(event) => setMaximum(event.target.value)}
            readOnly={locked}
            className="min-h-12 rounded-xl border border-slate-300 bg-white px-4 text-base font-normal shadow-sm"
          />
          <span className="text-xs font-normal text-[var(--brand-gray-admin)]">Whole number from 100 to 3,000.</span>
        </label>
      </div>
      <label className="grid gap-2 text-sm font-semibold">
        Reason for this change
        <textarea
          name="reason"
          required
          minLength={10}
          maxLength={500}
          rows={3}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          readOnly={locked}
          placeholder="Explain why the earning rate or cap is changing."
          className="rounded-xl border border-slate-300 bg-white p-4 text-sm font-normal shadow-sm"
        />
        <span className="text-xs font-normal text-[var(--brand-gray-admin)]">10–500 characters. Stored in the audit trail.</span>
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="min-h-12 rounded-xl bg-[var(--brand-navy)] px-5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Saving new version…" : state.status === "unknown" ? "Retry unchanged rule request" : "Save new rule version"}
        </button>
        <p className="text-xs text-[var(--brand-gray-admin)]">This action is append-only and audited.</p>
      </div>
      {state.status !== "idle" ? (
        <p
          role={state.status === "failed" || state.status === "unknown" ? "alert" : "status"}
          className={`rounded-lg p-3 text-sm ${state.status === "failed" || state.status === "unknown" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}
        >
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
