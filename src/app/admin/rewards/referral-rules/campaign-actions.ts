"use server";
import { randomUUID } from "node:crypto";
import { referralCampaignTransport, ReferralCampaignTransportError } from "@/lib/rewards/referral-campaign-transport";
import type { ReferralCampaignMutationResult } from "@/lib/rewards/referral-campaign-contract";

function failure(error: unknown): ReferralCampaignMutationResult {
  const code = error instanceof ReferralCampaignTransportError ? error.code : "unavailable";
  const locked = !(error instanceof ReferralCampaignTransportError) || error.attempted;
  const message = code === "forbidden" ? "A current GCP Rewards Super Admin session is required."
    : code === "disabled" ? "Saved referral campaign controls are switched off or unavailable."
    : code === "invalid" ? "Use an exact campaign UUID, saved rule version, ordered UTC deadlines and a 10–500 character reason."
    : code === "origin" ? "Open this workspace directly on Accqui and try again."
    : code === "conflict" ? "This request conflicts with an existing campaign. Reload to reconcile the saved terms."
    : "The service could not confirm this campaign request.";
  return { status: "error", locked, message: `${message}${locked ? " Keep the unchanged request ID and values for retry, or reload to reconcile. No award is confirmed." : ""}` };
}
export async function createReferralCampaignVersion(input: unknown, requestId: unknown, confirm: unknown): Promise<ReferralCampaignMutationResult> {
  try { return { status: "saved", campaign: await referralCampaignTransport.createVersion(input, requestId, confirm), nextRequestId: randomUUID(), pauseRequestId: randomUUID(),
    message: "Campaign terms saved. Existing enrollments retain their original terms. No funding or points award was activated." }; }
  catch (error) { return failure(error); }
}
export async function pauseReferralCampaignEnrollment(input: unknown, requestId: unknown, confirm: unknown): Promise<ReferralCampaignMutationResult> {
  try { return { status: "saved", campaign: await referralCampaignTransport.pause(input, requestId, confirm), nextRequestId: randomUUID(), pauseRequestId: randomUUID(),
    message: "New enrollment paused. Existing members retain their shared completion deadline. No points were awarded." }; }
  catch (error) { return failure(error); }
}
