"use server";

import { revalidatePath } from "next/cache";
import { revalidateCatalogueViews } from "@/lib/rewards/catalogue-revalidation";
import { z } from "zod";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { COMMANDS_REQUIRING_REASON, runAdminCommand, WEB_ADMIN_COMMANDS } from "@/lib/rewards/web-admin-ops";
import type { WebAdminCommand } from "@/lib/rewards/web-admin-ops";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";
import { adminCatalogueValues, type AdminCatalogueState } from "@/lib/rewards/admin-catalogue-form";
import { parsePartnerOpeningHours } from "@/lib/rewards/partner-opening-hours";

export type AdminCommandState = { status: "idle" | "done" | "pending" | "failed" | "unknown"; message: string; idempotencyKey: string; retry?: z.infer<typeof input> };

const input = z.object({
  type: z.enum(WEB_ADMIN_COMMANDS),
  resourceId: z.uuid(),
  reason: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
});

export async function adminCommandAction(previous: AdminCommandState, formData: FormData): Promise<AdminCommandState> {
  if (!isSuperAdminOperationsEnabled()) {
    return { ...previous, status: previous.retry ? "unknown" : "failed", message: "Super Admin operations are switched off in this environment.", idempotencyKey: previous.idempotencyKey };
  }
  const parsed = input.safeParse({
    type: formData.get("type"),
    resourceId: formData.get("resourceId"),
    reason: formData.get("reason") ?? undefined,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  const fresh = () => crypto.randomUUID();
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) {
    return { ...previous, status: previous.retry ? "unknown" : "failed", message: previous.retry ? "The earlier outcome is still unknown. Retry the unchanged request." : "Refresh the page and try again.", idempotencyKey: previous.idempotencyKey };
  }
  if (previous.retry && JSON.stringify(parsed.data) !== JSON.stringify(previous.retry)) {
    return { ...previous, message: "The earlier outcome is still unknown. Retry the unchanged request before making another change." };
  }
  if (COMMANDS_REQUIRING_REASON.has(parsed.data.type) && (parsed.data.reason ?? "").length < 3) {
    return { status: "failed", message: "Add a short reason. It is kept in the audit trail.", idempotencyKey: previous.idempotencyKey };
  }
  let token: string;
  try {
    await requireRewardsSuperAdmin();
    token = await rewardsApiBearerCredential();
  } catch {
    return { ...previous, status: previous.retry ? "unknown" : "failed", message: "A current super-admin session is required.", idempotencyKey: previous.idempotencyKey };
  }
  const result = await runAdminCommand(token, { type: parsed.data.type, resourceId: parsed.data.resourceId, reason: parsed.data.reason || undefined }, parsed.data.idempotencyKey)
    .catch(() => ({ state: "unavailable" as const }));
  if (result.state !== "ok") {
    const message = result.state === "forbidden"
      ? "Your account needs both super-admin access and an active Rewards operations membership."
      : result.state === "disabled" ? "Web administration is switched off for this environment." : "The outcome could not be confirmed. Check the business and audit trail, or retry this unchanged request.";
    if (result.state === "unavailable" || previous.retry) return { status: "unknown", message, idempotencyKey: previous.idempotencyKey, retry: parsed.data };
    return { status: "failed", message, idempotencyKey: fresh() };
  }
  revalidatePath("/admin/rewards", "layout");
  if (result.data.status === "denied") return { status: "failed", message: result.data.message, idempotencyKey: fresh() };
  if (result.data.status === "pending_server_authorisation") return { status: "pending", message: "Recorded for second approval. Nothing has changed yet.", idempotencyKey: fresh() };
  if (parsed.data.type.startsWith("catalogue.") || parsed.data.type === "partner.suspend" || parsed.data.type === "partner.reinstate") revalidateCatalogueViews();
  return { status: "done", message: "Done. The change is recorded in the audit trail.", idempotencyKey: fresh() };
}

const optionalNumber = (value: FormDataEntryValue | null): number | undefined =>
  value === null || value === "" ? undefined : Number(value);
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const colour = z.string().regex(/^#[0-9a-f]{6}$/i);
const adminId = z.uuid();

async function currentAdminToken(): Promise<string> {
  await requireRewardsSuperAdmin();
  return rewardsApiBearerCredential();
}

async function runCatalogueCommand(
  partnerId: string,
  command: { type: WebAdminCommand; resourceId: string; payload?: Record<string, unknown> },
  idempotencyKey: string,
  formData: FormData,
): Promise<AdminCatalogueState> {
  if (!isSuperAdminOperationsEnabled()) {
    return catalogueFailure(formData, "Super Admin operations are switched off in this environment.");
  }
  let token: string;
  try {
    token = await currentAdminToken();
  } catch {
    return catalogueFailure(formData, "A current super-admin session is required.");
  }
  const result = await runAdminCommand(token, command, idempotencyKey).catch(() => ({ state: "unavailable" as const }));
  if (result.state !== "ok") {
    if (result.state === "unavailable") return { status: "unknown", message: "The save outcome could not be confirmed. Check the business and audit trail, or retry this unchanged save.", idempotencyKey, values: adminCatalogueValues(formData) };
    return catalogueFailure(formData, result.state === "disabled" ? "Web administration is switched off in this environment." : "Your login does not have active Rewards operations authority.");
  }
  if (result.data.status === "denied") return catalogueFailure(formData, "The Rewards service refused this change. Check the fields and current business state.");
  if (result.data.resourceId !== command.resourceId) return { status: "unknown", message: "The save acknowledgement did not match this record. Check the business and audit trail before retrying.", idempotencyKey, values: adminCatalogueValues(formData) };
  if (result.data.status === "pending_server_authorisation") return { status: "pending", message: "Recorded for second approval. The catalogue change is not confirmed yet.", idempotencyKey: crypto.randomUUID(), values: adminCatalogueValues(formData) };
  revalidatePath("/admin/rewards", "layout");
  revalidateCatalogueViews();
  const target = command.type.startsWith("catalogue.offer.") ? "offer-" + command.resourceId : command.type.startsWith("catalogue.location.") ? "location-" + command.resourceId : "profile";
  return { status: "done", message: "Saved in the catalogue workspace and recorded in the audit trail.", idempotencyKey: crypto.randomUUID(), destination: `/admin/rewards/partners?business=${encodeURIComponent(partnerId)}&saved=1#${target}` };
}

function catalogueFailure(formData: FormData, message: string, fieldErrors?: Record<string, string>): AdminCatalogueState {
  return { status: "failed", message, idempotencyKey: crypto.randomUUID(), values: adminCatalogueValues(formData), ...(fieldErrors ? { fieldErrors } : {}) };
}

function validationFailure(formData: FormData, error: z.ZodError): AdminCatalogueState {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "form");
    fieldErrors[field] ??= `${field}: ${issue.message}`;
  }
  return catalogueFailure(formData, "Check the highlighted fields. Your draft is still here.", fieldErrors);
}

export async function updateAdminBusinessProfile(formData: FormData): Promise<AdminCatalogueState> {
  if (!isSuperAdminOperationsEnabled()) return catalogueFailure(formData, "Super Admin operations are switched off in this environment.");
  const parsed = z.object({
    partnerId: adminId, idempotencyKey: adminId,
    displayName: z.string().trim().min(1).max(200), category: z.string().trim().min(1).max(120),
    description: z.string().trim().min(20).max(1000), tags: z.string().trim().min(1).max(900),
    brandTint: colour,
  }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return validationFailure(formData, parsed.error);
  const value = parsed.data;
  return runCatalogueCommand(value.partnerId, {
    type: "catalogue.profile.update", resourceId: value.partnerId,
    payload: { displayName: value.displayName, category: value.category, description: value.description, tags: value.tags, brandTint: value.brandTint },
  }, value.idempotencyKey, formData);
}

export async function saveAdminLocation(formData: FormData): Promise<AdminCatalogueState> {
  if (!isSuperAdminOperationsEnabled()) return catalogueFailure(formData, "Super Admin operations are switched off in this environment.");
  const existingId = formData.get("locationId");
  const identity = z.object({ partnerId: adminId, idempotencyKey: adminId, locationId: adminId.optional() }).safeParse({ partnerId: formData.get("partnerId"), idempotencyKey: formData.get("idempotencyKey"), locationId: existingId || undefined });
  if (!identity.success) return validationFailure(formData, identity.error);
  const { partnerId, idempotencyKey } = identity.data;
  // The create record is stable across an unchanged retry, even if the first
  // response was lost after commit. Existing IDs still come from the editor.
  const locationId = identity.data.locationId ?? idempotencyKey;
  const hours = parsePartnerOpeningHours(formData);
  if (!hours.success) {
    const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const fieldErrors = Object.fromEntries(Object.entries(hours.fieldErrors).map(([field, message]) => [field, `${names[Number(field.split("-")[1])]}: ${message}`]));
    return catalogueFailure(formData, "Check the opening hours. Your changes are still here.", fieldErrors);
  }
  if (hours.hours.length === 0) return catalogueFailure(formData, "Enter at least one complete opening period.", { "opens-0": "Opening hours: at least one open day is required." });
  const payload = z.object({
    partnerId: adminId, name: z.string().trim().min(1).max(200), address: z.string().trim().min(1).max(500),
    postcode: z.string().trim().min(2).max(12), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
    openingHours: z.string().max(4000), visible: z.boolean(), primary: z.boolean(),
  }).safeParse({
    partnerId, name: formData.get("name"), address: formData.get("address"), postcode: formData.get("postcode"),
    latitude: optionalNumber(formData.get("latitude")), longitude: optionalNumber(formData.get("longitude")), openingHours: JSON.stringify(hours.hours),
    visible: formData.get("visible") === "on", primary: formData.get("primary") === "on",
  });
  if (!payload.success) return validationFailure(formData, payload.error);
  return runCatalogueCommand(partnerId, {
    type: existingId ? "catalogue.location.update" : "catalogue.location.create", resourceId: locationId, payload: payload.data,
  }, idempotencyKey, formData);
}

export async function saveAdminOffer(formData: FormData): Promise<AdminCatalogueState> {
  if (!isSuperAdminOperationsEnabled()) return catalogueFailure(formData, "Super Admin operations are switched off in this environment.");
  const existingId = formData.get("offerId");
  const identity = z.object({ partnerId: adminId, idempotencyKey: adminId, offerId: adminId.optional() }).safeParse({ partnerId: formData.get("partnerId"), idempotencyKey: formData.get("idempotencyKey"), offerId: existingId || undefined });
  if (!identity.success) return validationFailure(formData, identity.error);
  const { partnerId, idempotencyKey } = identity.data;
  const offerId = identity.data.offerId ?? idempotencyKey;
  const payload = z.object({
    partnerId: adminId, title: z.string().trim().min(1).max(200), description: z.string().max(2000),
    type: z.enum(["discount", "cashback", "gift", "points_bonus"]), discountPercent: z.number().int().min(1).max(100).optional(),
    pointsBonus: z.number().int().min(1).max(1_000_000).optional(), cashbackPence: z.number().int().min(1).max(1_000_000).optional(),
    terms: z.string().max(4000), validFrom: dateOnly, validTo: dateOnly, pointsCost: z.number().int().min(1).max(1_000_000).optional(),
    redemptionLimitPerMember: z.number().int().min(1).max(100), voucherValidityMinutes: z.number().int().min(2).max(60),
    status: z.enum(["draft", "active", "paused"]), maxRedemptions: z.number().int().min(1).max(10_000_000).optional(),
    fundingAttestationId: adminId.optional(), benefitSummary: z.string().trim().max(280).optional(),
    benefitValuePence: z.number().int().min(1).max(100_000).optional(), benefitValueKind: z.enum(["fixed", "up_to"]).optional(),
    restrictionsSummary: z.string().trim().max(500).optional(),
  }).superRefine((value, ctx) => {
    if (value.type === "discount" && value.discountPercent === undefined) ctx.addIssue({ code: "custom", path: ["discountPercent"], message: "Required for discounts" });
    if (value.type === "points_bonus" && value.pointsBonus === undefined) ctx.addIssue({ code: "custom", path: ["pointsBonus"], message: "Required for points bonuses" });
    if ((value.benefitValuePence === undefined) !== (value.benefitValueKind === undefined)) ctx.addIssue({ code: "custom", path: ["benefitValuePence"], message: "Value and value type must be supplied together" });
  }).safeParse({
    partnerId, title: formData.get("title"), description: String(formData.get("description") ?? ""), type: formData.get("type"),
    discountPercent: optionalNumber(formData.get("discountPercent")), pointsBonus: optionalNumber(formData.get("pointsBonus")),
    cashbackPence: optionalNumber(formData.get("cashbackPence")), terms: String(formData.get("terms") ?? ""),
    validFrom: formData.get("validFrom"), validTo: formData.get("validTo"), pointsCost: optionalNumber(formData.get("pointsCost")),
    redemptionLimitPerMember: optionalNumber(formData.get("redemptionLimitPerMember")) ?? 1,
    voucherValidityMinutes: optionalNumber(formData.get("voucherValidityMinutes")) ?? 10, status: formData.get("status") ?? "draft",
    maxRedemptions: optionalNumber(formData.get("maxRedemptions")), fundingAttestationId: String(formData.get("fundingAttestationId") ?? "") || undefined,
    benefitSummary: String(formData.get("benefitSummary") ?? "") || undefined,
    benefitValuePence: optionalNumber(formData.get("benefitValuePence")), benefitValueKind: String(formData.get("benefitValueKind") ?? "") || undefined,
    restrictionsSummary: String(formData.get("restrictionsSummary") ?? "") || undefined,
  });
  if (!payload.success) return validationFailure(formData, payload.error);
  return runCatalogueCommand(partnerId, {
    type: existingId ? "catalogue.offer.update" : "catalogue.offer.create", resourceId: offerId, payload: payload.data,
  }, idempotencyKey, formData);
}
