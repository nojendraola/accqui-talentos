"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { createRentEarningRule } from "@/lib/rewards/web-admin-ops";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";

export type RentEarningRuleState = {
  status: "idle" | "done" | "failed";
  message: string;
  idempotencyKey: string;
};

const input = z.object({
  pointsPerPound: z.coerce.number().int().min(1).max(10),
  monthlyMaxPoints: z.coerce.number().int().min(100).max(3_000),
  reason: z.string().trim().min(10).max(500),
  idempotencyKey: z.uuid(),
});

export async function updateRentEarningRuleAction(
  previous: RentEarningRuleState,
  formData: FormData,
): Promise<RentEarningRuleState> {
  if (!isSuperAdminOperationsEnabled()) {
    return {
      status: "failed",
      message: "Super Admin operations are switched off in this environment.",
      idempotencyKey: previous.idempotencyKey,
    };
  }
  const parsed = input.safeParse({
    pointsPerPound: formData.get("pointsPerPound"),
    monthlyMaxPoints: formData.get("monthlyMaxPoints"),
    reason: formData.get("reason"),
    idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) {
    return {
      status: "failed",
      message: "Check the whole-number limits and add a reason of at least 10 characters.",
      idempotencyKey: previous.idempotencyKey,
    };
  }

  let token: string;
  try {
    await requireRewardsSuperAdmin();
    token = await rewardsApiBearerCredential();
  } catch {
    return {
      status: "failed",
      message: "A current super-admin session is required.",
      idempotencyKey: previous.idempotencyKey,
    };
  }

  const result = await createRentEarningRule(token, {
    pointsPerPound: parsed.data.pointsPerPound,
    monthlyMaxPoints: parsed.data.monthlyMaxPoints,
    reason: parsed.data.reason,
  }, parsed.data.idempotencyKey);
  if (result.state !== "ok") {
    const message = result.state === "forbidden"
      ? "Your account needs super-admin access and an active Rewards operations membership."
      : result.state === "disabled"
        ? "Rent earning-rule administration is switched off in this environment."
        : "The Rewards service did not save the change. Nothing was changed—try again.";
    return { status: "failed", message, idempotencyKey: previous.idempotencyKey };
  }

  revalidatePath("/admin/rewards/economics");
  return {
    status: "done",
    message: `Version ${result.data.version} is active for future verified rent awards.`,
    idempotencyKey: crypto.randomUUID(),
  };
}
