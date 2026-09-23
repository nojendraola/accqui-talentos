"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/admin/guards";
import { COMMANDS_REQUIRING_REASON, runAdminCommand, WEB_ADMIN_COMMANDS } from "@/lib/rewards/web-admin-ops";
import type { WebAdminCommand } from "@/lib/rewards/web-admin-ops";
import { supabaseServer } from "@/lib/supabase/server";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";

export type AdminCommandState = { status: "idle" | "done" | "pending" | "failed"; message: string; idempotencyKey: string };

const input = z.object({
  type: z.enum(WEB_ADMIN_COMMANDS),
  resourceId: z.uuid(),
  reason: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
});

export async function adminCommandAction(previous: AdminCommandState, formData: FormData): Promise<AdminCommandState> {
  if (!isSuperAdminOperationsEnabled()) {
    return { status: "failed", message: "Super Admin operations are switched off in this environment.", idempotencyKey: previous.idempotencyKey };
  }
  const parsed = input.safeParse({
    type: formData.get("type"),
    resourceId: formData.get("resourceId"),
    reason: formData.get("reason") ?? undefined,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  const fresh = () => crypto.randomUUID();
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) {
    return { status: "failed", message: "Refresh the page and try again.", idempotencyKey: previous.idempotencyKey };
  }
  if (COMMANDS_REQUIRING_REASON.has(parsed.data.type) && (parsed.data.reason ?? "").length < 3) {
    return { status: "failed", message: "Add a short reason. It is kept in the audit trail.", idempotencyKey: previous.idempotencyKey };
  }
  let token: string;
  try {
    const actor = await requireSuperAdmin();
    const { data } = await (await supabaseServer()).auth.getSession();
    if (!data.session?.access_token || data.session.user.id !== actor.userId) throw new Error("session");
    token = data.session.access_token;
  } catch {
    return { status: "failed", message: "A current super-admin session is required.", idempotencyKey: previous.idempotencyKey };
  }
  const result = await runAdminCommand(token, { type: parsed.data.type, resourceId: parsed.data.resourceId, reason: parsed.data.reason || undefined }, parsed.data.idempotencyKey);
  if (result.state !== "ok") {
    const message = result.state === "forbidden"
      ? "Your account needs both super-admin access and an active Rewards operations membership."
      : result.state === "disabled" ? "Web administration is switched off for this environment." : "The Rewards service did not respond. Nothing was changed—try again.";
    return { status: "failed", message, idempotencyKey: result.state === "unavailable" ? previous.idempotencyKey : fresh() };
  }
  revalidatePath("/admin/rewards", "layout");
  if (result.data.status === "denied") return { status: "failed", message: result.data.message, idempotencyKey: fresh() };
  if (result.data.status === "pending_server_authorisation") return { status: "pending", message: "Recorded for second approval. Nothing has changed yet.", idempotencyKey: fresh() };
  return { status: "done", message: "Done. The change is recorded in the audit trail.", idempotencyKey: fresh() };
}

const optionalNumber = (value: FormDataEntryValue | null): number | undefined =>
  value === null || value === "" ? undefined : Number(value);
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const colour = z.string().regex(/^#[0-9a-f]{6}$/i);
const adminId = z.uuid();
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

async function currentAdminToken(): Promise<string> {
  const actor = await requireSuperAdmin();
  const { data } = await (await supabaseServer()).auth.getSession();
  if (!data.session?.access_token || data.session.user.id !== actor.userId) throw new Error("session");
  return data.session.access_token;
}

async function runCatalogueCommand(
  partnerId: string,
  command: { type: WebAdminCommand; resourceId: string; payload?: Record<string, unknown> },
  idempotencyKey: string,
): Promise<never> {
  if (!isSuperAdminOperationsEnabled()) {
    redirect("/admin/rewards/partners?error=disabled");
  }
  let saved = false;
  try {
    const token = await currentAdminToken();
    const result = await runAdminCommand(token, command, adminId.parse(idempotencyKey));
    saved = result.state === "ok" && result.data.status === "authorised";
  } catch {
    saved = false;
  }
  revalidatePath("/admin/rewards", "layout");
  redirect(`/admin/rewards/partners?business=${encodeURIComponent(partnerId)}&${saved ? "saved=1" : "error=save"}`);
}

export async function updateAdminBusinessProfile(formData: FormData): Promise<never> {
  if (!isSuperAdminOperationsEnabled()) redirect("/admin/rewards/partners?error=disabled");
  const parsed = z.object({
    partnerId: adminId, idempotencyKey: adminId,
    displayName: z.string().trim().min(1).max(200), category: z.string().trim().min(1).max(120),
    description: z.string().trim().min(20).max(1000), tags: z.string().trim().min(1).max(900),
    brandTint: colour,
  }).parse(Object.fromEntries(formData));
  return runCatalogueCommand(parsed.partnerId, {
    type: "catalogue.profile.update", resourceId: parsed.partnerId,
    payload: { displayName: parsed.displayName, category: parsed.category, description: parsed.description, tags: parsed.tags, brandTint: parsed.brandTint },
  }, parsed.idempotencyKey);
}

function openingHours(formData: FormData): string {
  const hours = days.flatMap((_, day) => {
    const opens = String(formData.get(`opens-${day}`) ?? "");
    const closes = String(formData.get(`closes-${day}`) ?? "");
    return opens && closes ? [{ day, opens, closes }] : [];
  });
  return JSON.stringify(z.array(z.object({
    day: z.number().int().min(0).max(6), opens: z.string().regex(/^\d{2}:\d{2}$/), closes: z.string().regex(/^\d{2}:\d{2}$/),
  })).min(1).max(7).parse(hours));
}

export async function saveAdminLocation(formData: FormData): Promise<never> {
  if (!isSuperAdminOperationsEnabled()) redirect("/admin/rewards/partners?error=disabled");
  const partnerId = adminId.parse(formData.get("partnerId"));
  const existingId = formData.get("locationId");
  const locationId = typeof existingId === "string" && existingId ? adminId.parse(existingId) : crypto.randomUUID();
  const payload = z.object({
    partnerId: adminId, name: z.string().trim().min(1).max(200), address: z.string().trim().min(1).max(500),
    postcode: z.string().trim().min(2).max(12), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
    openingHours: z.string().max(4000), visible: z.boolean(), primary: z.boolean(),
  }).parse({
    partnerId, name: formData.get("name"), address: formData.get("address"), postcode: formData.get("postcode"),
    latitude: Number(formData.get("latitude")), longitude: Number(formData.get("longitude")), openingHours: openingHours(formData),
    visible: formData.get("visible") === "on", primary: formData.get("primary") === "on",
  });
  return runCatalogueCommand(partnerId, {
    type: existingId ? "catalogue.location.update" : "catalogue.location.create", resourceId: locationId, payload,
  }, String(formData.get("idempotencyKey") ?? ""));
}

export async function saveAdminOffer(formData: FormData): Promise<never> {
  if (!isSuperAdminOperationsEnabled()) redirect("/admin/rewards/partners?error=disabled");
  const partnerId = adminId.parse(formData.get("partnerId"));
  const existingId = formData.get("offerId");
  const offerId = typeof existingId === "string" && existingId ? adminId.parse(existingId) : crypto.randomUUID();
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
  }).parse({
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
  return runCatalogueCommand(partnerId, {
    type: existingId ? "catalogue.offer.update" : "catalogue.offer.create", resourceId: offerId, payload,
  }, String(formData.get("idempotencyKey") ?? ""));
}
