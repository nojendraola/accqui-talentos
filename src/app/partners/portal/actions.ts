"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { partnerRedemptionInput, type PartnerRedemptionActionState } from "@/lib/rewards/partner-redemption-action";
import { isPartnerRedemptionEnabled, submitPartnerCommand, type PartnerCommand, validatePartnerRedemption } from "@/lib/rewards/partner-workspace";

const id = z.uuid();
const optionalInt = (value: FormDataEntryValue | null) => value === null || value === "" ? undefined : Number(value);
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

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
