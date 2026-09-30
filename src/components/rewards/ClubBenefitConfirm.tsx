"use client";
import { useActionState } from "react";
import { confirmLocalBenefit, type ClubConfirmationState } from "@/app/partners/portal/club-actions";

export function ClubBenefitConfirm({ partnerId, redemptionId, idempotencyKey }: { partnerId: string; redemptionId: string; idempotencyKey: string }) {
  const initial: ClubConfirmationState = { status: "idle", message: "", idempotencyKey };
  const [state, action, pending] = useActionState(confirmLocalBenefit, initial);
  return <form action={action}>
    <input type="hidden" name="partnerId" value={partnerId} /><input type="hidden" name="redemptionId" value={redemptionId} /><input type="hidden" name="idempotencyKey" value={state.idempotencyKey} />
    <button className="portal-primary" disabled={pending || state.status === "success"} type="submit">{pending ? "Recording…" : state.status === "success" ? "Honoured" : "Confirm benefit honoured"}</button>
    {state.message ? <p role={state.status === "error" ? "alert" : "status"}>{state.message}</p> : null}
  </form>;
}
