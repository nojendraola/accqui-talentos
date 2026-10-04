"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { getAdminBusiness } from "@/lib/rewards/web-admin-ops";
import { analyzeDealWithGemini, DealAssistantUnavailableError } from "@/lib/rewards/deal-assistant-gemini";
import { isDealAssistantEnabled, type DealAnalysisResult } from "@/lib/rewards/deal-assistant";
import { consumeDealAssistantQuota } from "@/lib/rewards/deal-assistant-rate-limit";

export type AdminDealAssistantState = {
  status: "idle" | "success" | "error";
  code: "idle" | "success" | "disabled" | "invalid" | "forbidden" | "rate_limited" | "unavailable";
  message: string;
  businessId?: string;
  sourceText?: string;
  draft?: DealAnalysisResult;
  idempotencyKey?: string;
};

function failure(code: AdminDealAssistantState["code"], message: string): AdminDealAssistantState {
  return { status: "error", code, message };
}

export async function analyseAdminDeal(_previous: AdminDealAssistantState, formData: FormData): Promise<AdminDealAssistantState> {
  const input = z.object({ partnerId: z.uuid(), rawDeal: z.string().trim().min(10).max(5_000) }).safeParse({
    partnerId: formData.get("partnerId"), rawDeal: formData.get("rawDeal"),
  });
  if (!input.success) return failure("invalid", "Select a business and add the full partner agreement, between 10 and 5,000 characters.");
  if (!isSuperAdminOperationsEnabled() || !isDealAssistantEnabled()) return failure("disabled", "The AI offer assistant is switched off in this environment.");

  let token: string;
  try {
    await requireRewardsSuperAdmin();
    token = await rewardsApiBearerCredential();
  } catch {
    return failure("forbidden", "A current super-admin session is required.");
  }
  try {
    const business = await getAdminBusiness(token, input.data.partnerId);
    if (business.state !== "ok") return failure(business.state, business.state === "forbidden" ? "Business access could not be confirmed." : business.state === "disabled" ? "Business operations are switched off." : "The business could not be loaded. Refresh and try again.");
    if (business.data.id !== input.data.partnerId || business.data.status !== "active") return failure("forbidden", "Select an active, authorised business before preparing an offer.");
  } catch {
    return failure("unavailable", "The business could not be loaded. Refresh and try again.");
  }
  if (!consumeDealAssistantQuota(input.data.partnerId)) return failure("rate_limited", "Too many requests for this business. Wait a few minutes and try again.");

  try {
    const draft = await analyzeDealWithGemini({ rawDeal: input.data.rawDeal, analysisDate: new Date().toISOString().slice(0, 10) });
    return { status: "success", code: "success", message: "Analysis ready. Review the details before creating a draft.", businessId: input.data.partnerId, sourceText: input.data.rawDeal, draft, idempotencyKey: randomUUID() };
  } catch (error) {
    if (error instanceof DealAssistantUnavailableError && error.code === "DISABLED") return failure("disabled", "The AI offer assistant is switched off in this environment.");
    return failure("unavailable", "The AI offer assistant could not analyse this agreement. Nothing was saved.");
  }
}
