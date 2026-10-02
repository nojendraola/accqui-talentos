"use server";
import { randomUUID } from "node:crypto";
import { referralRulesTransport, ReferralRulesTransportError } from "@/lib/rewards/referral-rules-transport";
import type { RuleVersionResult, RulePreviewResult } from "./contract";

function message(error: unknown) {
  const code = error instanceof ReferralRulesTransportError ? error.code : "unavailable";
  return code === "forbidden" ? "A current GCP Rewards Super Admin session is required."
    : code === "disabled" ? "Referral rule controls are switched off or unavailable."
    : code === "invalid" ? "Use the exact rule fields, bounded amounts or nulls, a 10–500 character reason and distinct member UUIDs."
    : code === "origin" ? "Open this workspace directly on Accqui and try again."
    : code === "conflict" ? "This request conflicts with an earlier version. Reconcile the saved rule before starting another request."
    : "The service could not confirm the result.";
}
export async function createReferralRuleVersion(input: unknown, requestId: unknown, confirm: unknown): Promise<RuleVersionResult> {
  try {
    const rules = await referralRulesTransport.createVersion(input, requestId, confirm);
    return { status: "saved", rules, nextRequestId: randomUUID(), message: `Version ${rules.version} recorded. No points were awarded; the award engine remains unavailable.` };
  } catch (error) {
    const locked = !(error instanceof ReferralRulesTransportError) || error.attempted;
    return { status: "error", locked, message: `${message(error)}${locked ? " Retain this request ID and unchanged values for retry, or reload to reconcile the saved rule." : ""}` };
  }
}
export async function previewReferralQualification(input: unknown): Promise<RulePreviewResult> {
  try { return { status: "preview", preview: await referralRulesTransport.preview(input), message: "Preview only. No award, reservation, cap check or exactly-once execution was performed." }; }
  catch (error) { return { status: "error", message: message(error) }; }
}
