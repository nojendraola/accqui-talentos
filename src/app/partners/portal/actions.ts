"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { partnerRedemptionInput, type PartnerRedemptionActionState } from "@/lib/rewards/partner-redemption-action";
import { getOwnPartnerAccess } from "@/lib/rewards/partner-access";
import { analyzeDealWithGemini, DealAssistantUnavailableError } from "@/lib/rewards/deal-assistant-gemini";
import { isDealAssistantEnabled, type DealAnalysisResult } from "@/lib/rewards/deal-assistant";
import { isPartnerRedemptionEnabled, submitPartnerCommand, type PartnerCommand, validatePartnerRedemption } from "@/lib/rewards/partner-workspace";
import { supabaseAdmin } from "@/lib/supabase/admin";

const id = z.uuid();
const optionalInt = (value: FormDataEntryValue | null) => value === null || value === "" ? undefined : Number(value);
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type PartnerDealAssistantState = {
  status: "idle" | "success" | "error";
  code: "idle" | "success" | "disabled" | "invalid" | "forbidden" | "rate_limited" | "unavailable";
  message: string;
  draft?: DealAnalysisResult;
  inferredFields?: string[];
  uncertainFields?: Record<string, string>;
  idempotencyKey?: string;
};

function dealFailure(code: PartnerDealAssistantState["code"], message: string): PartnerDealAssistantState {
  return { status: "error", code, message };
}

function dealUncertainties(draft: DealAnalysisResult): Record<string, string> {
  const fields: Array<[keyof DealAnalysisResult, string]> = [
    ["title", "Add a clear customer-facing title."],
    ["description", "Describe what the member receives."],
    ["type", "Choose the correct offer type."],
    ["validFrom", "Confirm the agreed start date."],
    ["validTo", "Confirm the agreed end date."],
    ["maxRedemptions", "Confirm how many people may use this offer."],
    ["redemptionLimitPerMember", "Confirm how often each member may use it."],
    ["terms", "Confirm exclusions, minimum spend and combination rules."],
  ];
  return Object.fromEntries(fields.flatMap(([field, copy]) => draft[field] === null ? [[field, copy]] : []));
}

export async function analysePartnerDeal(
  _previous: PartnerDealAssistantState,
  formData: FormData,
): Promise<PartnerDealAssistantState> {
  const parsed = z.object({
    partnerId: z.uuid(),
    rawDeal: z.string().trim().min(10).max(5_000),
  }).safeParse({ partnerId: formData.get("partnerId"), rawDeal: formData.get("rawDeal") });
  if (!parsed.success) return dealFailure("invalid", "Add the full partner agreement and try again.");
  if (!isDealAssistantEnabled()) {
    return dealFailure("disabled", "The Deal Assistant is currently switched off.");
  }

  const access = await getOwnPartnerAccess();
  if (access.state !== "ready" || !access.assignments.some((row) =>
    row.partner_id === parsed.data.partnerId && row.status === "active")) {
    return dealFailure("forbidden", "Business access could not be confirmed.");
  }

  const actor = await (await import("@/lib/supabase/server")).supabaseServer();
  const { data: userData, error: userError } = await actor.auth.getUser();
  if (userError || !userData.user?.id || userData.user.is_anonymous) {
    return dealFailure("forbidden", "Sign in again to analyse this agreement.");
  }
  const limit = await supabaseAdmin().rpc("rate_limit_hit", {
    p_bucket: `partner-deal-ai:${userData.user.id}`,
    p_window_seconds: 3600,
    p_max: 30,
  });
  if (limit.error || limit.data !== true) {
    return dealFailure("rate_limited", "The Deal Assistant has reached its hourly limit. Try again later.");
  }

  try {
    const draft = await analyzeDealWithGemini({
      rawDeal: parsed.data.rawDeal,
      analysisDate: new Date().toISOString().slice(0, 10),
    });
    const inferredFields = Object.entries(draft)
      .filter(([field, value]) => !["warnings", "confidence", "pointsCost"].includes(field) && value !== null)
      .map(([field]) => field);
    return {
      status: "success", code: "success",
      message: "Draft prepared. Check every field before saving.",
      draft, inferredFields, uncertainFields: dealUncertainties(draft),
      idempotencyKey: randomUUID(),
    };
  } catch (error) {
    if (error instanceof DealAssistantUnavailableError && error.code === "DISABLED") {
      return dealFailure("disabled", "The Deal Assistant is currently switched off.");
    }
    return dealFailure("unavailable", "The Deal Assistant could not prepare a draft. Nothing was saved.");
  }
}

async function run(formData: FormData, command: PartnerCommand, section: string): Promise<never> {
  const partnerId = id.parse(formData.get("partnerId"));
  const idempotencyKey = String(formData.get("idempotencyKey") ?? "");
  try {
    await submitPartnerCommand(partnerId, command, idempotencyKey);
  } catch {
    redirect(`/partners/portal/${section}?partner=${partnerId}&error=save`);
  }
  revalidatePath("/partners/portal");
  redirect(`/partners/portal/${section}?partner=${partnerId}&saved=1`);
}

export async function updatePartnerProfile(formData: FormData): Promise<never> {
  return run(formData, { type: "profile.update", payload: {
    displayName: z.string().trim().min(1).max(200).parse(formData.get("displayName")),
    category: z.string().trim().min(1).max(120).parse(formData.get("category")),
    description: z.string().trim().min(20).max(1000).parse(formData.get("description")),
    tags: z.string().trim().min(1).max(900).parse(formData.get("tags")),
    brandTint: z.string().regex(/^#[0-9a-f]{6}$/i).parse(formData.get("brandTint")),
  } }, "business");
}

function offerPayload(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""), description: String(formData.get("description") ?? ""),
    type: String(formData.get("type") ?? ""), discountPercent: optionalInt(formData.get("discountPercent")),
    pointsBonus: optionalInt(formData.get("pointsBonus")), cashbackPence: optionalInt(formData.get("cashbackPence")),
    termsAndConditions: String(formData.get("terms") ?? ""), maxRedemptions: optionalInt(formData.get("maxRedemptions")),
    validFrom: String(formData.get("validFrom") ?? ""), validTo: String(formData.get("validTo") ?? ""),
    pointsCost: optionalInt(formData.get("pointsCost")), redemptionLimitPerMember: optionalInt(formData.get("redemptionLimitPerMember")) ?? 1,
    voucherValidityMinutes: optionalInt(formData.get("voucherValidityMinutes")) ?? 10,
  };
}

export async function savePartnerOffer(formData: FormData): Promise<never> {
  const offerId = formData.get("offerId");
  return run(formData, {
    type: typeof offerId === "string" && offerId ? "offer.update" : "offer.create",
    resourceId: typeof offerId === "string" && offerId ? id.parse(offerId) : undefined,
    payload: offerPayload(formData),
  }, "offers");
}

export async function setPartnerOfferStatus(formData: FormData): Promise<never> {
  const action = formData.get("offerAction");
  return run(formData, {
    type: action === "publish" ? "offer.publish" : "offer.pause",
    resourceId: id.parse(formData.get("offerId")),
  }, "offers");
}

export async function updatePartnerLocation(formData: FormData): Promise<never> {
  const hours = days.flatMap((_, day) => {
    const opens = String(formData.get(`opens-${day}`) ?? "");
    const closes = String(formData.get(`closes-${day}`) ?? "");
    return opens && closes ? [{ day, opens, closes }] : [];
  });
  return run(formData, { type: "location.update", resourceId: id.parse(formData.get("locationId")), payload: {
    name: String(formData.get("name") ?? ""), address: String(formData.get("address") ?? ""),
    postcode: String(formData.get("postcode") ?? ""), latitude: Number(formData.get("latitude")),
    longitude: Number(formData.get("longitude")), openingHours: JSON.stringify(hours),
    visible: formData.get("visible") === "on", primary: formData.get("primary") === "on",
  } }, "locations");
}

export async function validateRewardCode(
  previous: PartnerRedemptionActionState,
  formData: FormData,
): Promise<PartnerRedemptionActionState> {
  if (!isPartnerRedemptionEnabled()) {
    return { ok: false, code: "disabled", message: "Reward validation is not available yet.", idempotencyKey: previous.idempotencyKey };
  }
  const parsed = partnerRedemptionInput.safeParse({
    partnerId: formData.get("partnerId"), locationId: formData.get("locationId"),
    code: formData.get("code"), idempotencyKey: formData.get("idempotencyKey"),
  });
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) {
    return { ok: false, code: "invalid", message: "Check the reward code and location, then try again.", idempotencyKey: previous.idempotencyKey };
  }
  try {
    const receipt = await validatePartnerRedemption(parsed.data);
    revalidatePath("/partners/portal/validate");
    return {
      ok: true, code: "redeemed", message: "Reward accepted.", idempotencyKey: randomUUID(),
      receipt: { offerTitle: receipt.offerTitle, pointsCost: receipt.pointsCost, memberRef: receipt.memberRef, redeemedAt: receipt.redeemedAt },
    };
  } catch {
    return { ok: false, code: "unavailable", message: "This code is invalid, expired or already used.", idempotencyKey: randomUUID() };
  }
}
