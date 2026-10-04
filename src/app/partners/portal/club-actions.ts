"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getOwnPartnerAccess } from "@/lib/rewards/partner-access";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { confirmClubBenefit } from "@/lib/rewards/renter-club-partner";

export type ClubConfirmationState = { status: "idle" | "success" | "error"; message: string; idempotencyKey: string };

export async function confirmLocalBenefit(previous: ClubConfirmationState, form: FormData): Promise<ClubConfirmationState> {
  const failed = { ...previous, status: "error" as const, message: "We couldn’t confirm that benefit. Check access and try again." };
  if (!isRenterClubEnabled()) return { ...failed, message: "Local offer tracking is paused." };
  const parsed = z.object({ partnerId: z.uuid(), redemptionId: z.uuid(), idempotencyKey: z.uuid() }).safeParse({ partnerId: form.get("partnerId"), redemptionId: form.get("redemptionId"), idempotencyKey: form.get("idempotencyKey") });
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) return failed;
  const access = await getOwnPartnerAccess();
  // The unified business workspace retains manager as its database role.
  // Read-only assignments cannot turn an activation into a merchant report.
  if (access.state !== "ready" || !access.assignments.some((row) => row.partner_id === parsed.data.partnerId && row.status === "active" && ["owner", "manager", "staff"].includes(row.role))) return failed;
  try { await confirmClubBenefit(parsed.data.partnerId, parsed.data.redemptionId, parsed.data.idempotencyKey); }
  catch { return failed; }
  revalidatePath("/partners/portal", "layout");
  return { ...previous, status: "success", message: "Benefit recorded as honoured by your business. No payment was verified." };
}
