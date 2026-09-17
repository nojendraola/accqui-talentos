"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { isVisitCheckInEnabled, RewardsGatewayError, submitMemberVisitCheckIn } from "@/lib/rewards/gateway";
import { type VisitCheckInActionState, visitCheckInError, visitCheckInInput } from "@/lib/rewards/visits";

export async function submitVisitCheckIn(
  _previous: VisitCheckInActionState,
  formData: FormData,
): Promise<VisitCheckInActionState> {
  if (!isVisitCheckInEnabled()) {
    return { ok: false, code: "disabled", message: "Visit check-in is coming soon.", idempotencyKey: _previous.idempotencyKey };
  }

  const parsed = visitCheckInInput.safeParse({
    code: formData.get("code"),
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success) {
    return { ok: false, code: "invalid", message: "Enter the 12-character code shown by the business.", idempotencyKey: _previous.idempotencyKey };
  }

  try {
    const confirmed = await submitMemberVisitCheckIn(parsed.data);
    revalidatePath("/app");
    revalidatePath("/app/activity");
    revalidatePath("/app/journeys");
    return {
      ok: true,
      code: "confirmed",
      message: confirmed.bonusPoints > 0 ? "Visit and journey bonus confirmed." : "Visit confirmed.",
      idempotencyKey: randomUUID(),
      ...confirmed,
    };
  } catch (error) {
    return visitCheckInError(error instanceof RewardsGatewayError ? error.status : undefined, parsed.data.idempotencyKey);
  }
}
