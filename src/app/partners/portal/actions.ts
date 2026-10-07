"use server";

import { revalidatePath } from "next/cache";
import { revalidateCatalogueViews } from "@/lib/rewards/catalogue-revalidation";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { partnerRedemptionInput, type PartnerRedemptionActionState } from "@/lib/rewards/partner-redemption-action";
import { getOwnPartnerAccess } from "@/lib/rewards/partner-access";
import { analyzeDealWithGemini, DealAssistantUnavailableError } from "@/lib/rewards/deal-assistant-gemini";
import { isDealAssistantEnabled, type DealAnalysisResult } from "@/lib/rewards/deal-assistant";
import { consumeDealAssistantQuota } from "@/lib/rewards/deal-assistant-rate-limit";
import { isPartnerRedemptionEnabled, PartnerWorkspaceError, submitPartnerCommand, type PartnerCommand, validatePartnerRedemption } from "@/lib/rewards/partner-workspace";
import { parsePartnerOpeningHours } from "@/lib/rewards/partner-opening-hours";
import type { PartnerFormState } from "./form-state";

const id = z.uuid();
const optionalInt = (value: FormDataEntryValue | null) => value === null || value === "" ? undefined : Number(value);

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
  if (!consumeDealAssistantQuota(parsed.data.partnerId)) {
    return dealFailure("rate_limited", "Too many requests. Wait a few minutes and try again.");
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

const editableFields = ["partnerId", "offerId", "offerAction", "locationId", "displayName", "category", "description", "tags", "brandTint", "title", "type", "discountPercent", "pointsBonus", "cashbackPence", "terms", "maxRedemptions", "validFrom", "validTo", "pointsCost", "redemptionLimitPerMember", "voucherValidityMinutes", "name", "address", "postcode", "latitude", "longitude", "visible", "primary",
  ...Array.from({ length: 7 }, (_, day) => [`opens-${day}`, `closes-${day}`]).flat()];

function submittedValues(form: FormData): Record<string, string[]> {
  return Object.fromEntries(editableFields.map(name => [name, form.getAll(name).filter((value): value is string => typeof value === "string")]));
}

async function run(previous: PartnerFormState, form: FormData, section: string, build: () => PartnerCommand): Promise<PartnerFormState> {
  const values = submittedValues(form);
  const failure = (code: PartnerFormState["code"], message: string, fieldErrors: Record<string, string> = {}, uncertain = false): PartnerFormState =>
    ({ status: "error", code, message, values, fieldErrors, uncertain, idempotencyKey: previous.idempotencyKey });
  const partner = id.safeParse(form.get("partnerId"));
  if (!partner.success || !id.safeParse(previous.idempotencyKey).success || form.get("idempotencyKey") !== previous.idempotencyKey) {
    return failure("invalid", "The business or operation reference is invalid. Reload this workspace to continue.");
  }
  let command: PartnerCommand;
  try { command = build(); } catch (error) {
    const fieldErrors: Record<string, string> = {};
    if (error instanceof z.ZodError) for (const issue of error.issues) fieldErrors[issue.path[0] === "termsAndConditions" ? "terms" : String(issue.path[0] ?? "form")] = issue.message;
    if (error instanceof OpeningHoursValidationError) Object.assign(fieldErrors, error.fieldErrors);
    return failure("invalid", "Check the highlighted fields. Your draft is still here.", fieldErrors);
  }
  const access = await getOwnPartnerAccess();
  if (access.state === "unauthenticated") return failure("authentication", "Sign in again before saving. Your draft is still here.");
  if (access.state !== "ready") return failure("unavailable", "Business access is temporarily unavailable. Your draft is still here.");
  if (!access.assignments.some(row => row.partner_id === partner.data && row.status === "active")) {
    return failure("forbidden", "Business access could not be confirmed. Your draft is still here.");
  }
  try {
    await submitPartnerCommand(partner.data, command, previous.idempotencyKey);
  } catch (error) {
    const status = error instanceof PartnerWorkspaceError ? error.status : undefined;
    if (status === 401) return failure("authentication", "Sign in again before saving. Your draft is still here.");
    if (status === 403 || status === 404) return failure("forbidden", "This change was not authorised. Check your business access.");
    if (status === 400 || status === 422 || status === 409) return failure("rejected", "The service rejected this change. Review the fields and the saved record before trying again.");
    return failure("unavailable", "We couldn’t confirm whether this change was saved. Check the saved record or retry this same change.", {}, true);
  }
  // Only an authoritative acknowledgement releases the old operation reference.
  // Returning state also keeps another rejected editor on this page intact.
  revalidatePath(`/partners/portal/${section}`);
  revalidateCatalogueViews();
  return { status: "success", message: "Saved successfully.", idempotencyKey: randomUUID(), values: command.type === "offer.create" ? {} : values, fieldErrors: {}, uncertain: false };
}

export async function updatePartnerProfile(previous: PartnerFormState, form: FormData): Promise<PartnerFormState> {
  return run(previous, form, "business", () => ({ type: "profile.update", payload: z.object({
    displayName: z.string().trim().min(1).max(200), category: z.string().trim().min(1).max(120),
    description: z.string().trim().min(20).max(1000), tags: z.string().trim().min(1).max(900),
    brandTint: z.string().regex(/^#[0-9a-f]{6}$/i),
  }).parse(Object.fromEntries(["displayName", "category", "description", "tags", "brandTint"].map(name => [name, form.get(name)]))) }));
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

const positiveInt = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional();
const offerFormSchema = z.object({
  title: z.string().trim().min(1).max(200), description: z.string().max(2000),
  type: z.enum(["discount", "points_bonus", "cashback", "gift"]),
  discountPercent: z.number().int().min(1).max(100).optional(), pointsBonus: positiveInt,
  cashbackPence: positiveInt, pointsCost: positiveInt, maxRedemptions: positiveInt,
  termsAndConditions: z.string().max(4000), validFrom: z.iso.date(), validTo: z.iso.date(),
  redemptionLimitPerMember: z.number().int().min(1).max(100), voucherValidityMinutes: z.number().int().min(2).max(60),
}).refine(value => value.validFrom <= value.validTo, { path: ["validTo"], message: "The end date must be on or after the start date." });

export async function savePartnerOffer(previous: PartnerFormState, formData: FormData): Promise<PartnerFormState> {
  return run(previous, formData, "offers", () => {
    const offerId = formData.get("offerId");
    return { type: typeof offerId === "string" && offerId ? "offer.update" : "offer.create",
      resourceId: typeof offerId === "string" && offerId ? id.parse(offerId) : undefined,
      payload: offerFormSchema.parse(offerPayload(formData)) };
  });
}

export async function setPartnerOfferStatus(previous: PartnerFormState, formData: FormData): Promise<PartnerFormState> {
  return run(previous, formData, "offers", () => ({
    type: z.enum(["publish", "pause"]).parse(formData.get("offerAction")) === "publish" ? "offer.publish" : "offer.pause",
    resourceId: id.parse(formData.get("offerId")),
  }));
}

class OpeningHoursValidationError extends Error {
  constructor(readonly fieldErrors: Record<string, string>) { super("Opening hours are incomplete."); }
}

export async function updatePartnerLocation(previous: PartnerFormState, form: FormData): Promise<PartnerFormState> {
  return run(previous, form, "locations", () => {
    const hours = parsePartnerOpeningHours(form);
    if (!hours.success) throw new OpeningHoursValidationError(hours.fieldErrors);
    const fields = z.object({ name: z.string().trim().min(1), address: z.string().trim().min(1), postcode: z.string().trim().min(1),
      latitude: z.coerce.number().min(-90).max(90), longitude: z.coerce.number().min(-180).max(180),
    }).parse(Object.fromEntries(["name", "address", "postcode", "latitude", "longitude"].map(name => [name, form.get(name) || undefined])));
    return { type: "location.update", resourceId: id.parse(form.get("locationId")), payload: { ...fields,
      openingHours: JSON.stringify(hours.hours), visible: form.get("visible") === "on", primary: form.get("primary") === "on",
    } };
  });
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
  } catch (error) {
    const status = error instanceof PartnerWorkspaceError ? error.status : undefined;
    const message = status === 401 ? "Sign in again before validating this reward."
      : status === 403 ? "Your business access could not be confirmed. Contact your partner manager."
        : status === 400 || status === 404 || status === 409 || status === 422 ? "This code is invalid, expired or already used."
          : "Reward validation is unavailable. Acceptance is unconfirmed; check recent validations or retry the same code and location.";
    const code = status === 401 ? "authentication" : status === 403 ? "forbidden"
      : status === 400 || status === 404 || status === 409 || status === 422 ? "invalid" : "unavailable";
    return { ok: false, code, message, uncertain: code === "unavailable", idempotencyKey: previous.idempotencyKey };
  }
}
