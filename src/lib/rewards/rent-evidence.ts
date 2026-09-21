import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

const result = z.object({
  id: z.uuid(), tenancyMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  status: z.enum(["processing", "verified", "more_information_required", "duplicate", "not_eligible", "technical_failure"]),
  decisionCode: z.string(), pointsAwarded: z.number().int().min(0), createdAt: z.string(),
});
const list = z.object({ items: z.array(result).max(24) });
export type RentEvidenceResult = z.infer<typeof result>;

export const rentEvidenceInput = z.object({
  tenancyMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountPounds: z.coerce.number().positive().max(100_000),
  recipientType: z.enum(["landlord", "letting_agency", "student_accommodation", "friend_or_housemate", "family", "other"]),
  payerType: z.enum(["self", "parent_or_sponsor", "friend_or_housemate", "other"]),
  recipientName: z.string().trim().min(2).max(160),
});

export function isRentEvidenceEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_RENT_EVIDENCE_ENABLED === "true";
}

async function credentials(): Promise<{ origin: string; token: string }> {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new Error("Rewards service is not configured");
  const url = new URL(raw);
  if ((process.env.NODE_ENV === "production" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) throw new Error("Rewards service configuration is invalid");
  const db = await supabaseServer();
  const [{ data: userData }, { data: sessionData }] = await Promise.all([db.auth.getUser(), db.auth.getSession()]);
  if (!userData.user || userData.user.is_anonymous || !sessionData.session?.access_token || sessionData.session.user.id !== userData.user.id) throw new Error("Sign in again");
  return { origin: url.origin, token: sessionData.session.access_token };
}

export async function getRentEvidenceHistory(): Promise<RentEvidenceResult[]> {
  if (!isRentEvidenceEnabled()) return [];
  const { origin, token } = await credentials();
  const response = await fetch(`${origin}/v1/rent/evidence-submissions`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Rent evidence history is unavailable");
  return list.parse(await response.json()).items;
}

export async function submitRentEvidence(fields: z.infer<typeof rentEvidenceInput>, file: File): Promise<RentEvidenceResult> {
  if (!isRentEvidenceEnabled()) throw new Error("Rent evidence is not enabled");
  if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type) || file.size < 1 || file.size > 8 * 1024 * 1024) throw new Error("Choose a JPG, PNG or PDF under 8 MB");
  const { origin, token } = await credentials();
  const response = await fetch(`${origin}/v1/rent/evidence-submissions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`, "content-type": file.type, "idempotency-key": randomUUID(),
      "x-rent-tenancy-month": fields.tenancyMonth, "x-rent-payment-date": fields.paymentDate,
      "x-rent-amount-pence": String(Math.round(fields.amountPounds * 100)),
      "x-rent-recipient-type": fields.recipientType, "x-rent-payer-type": fields.payerType,
      "x-rent-recipient-name": fields.recipientName,
    },
    body: await file.arrayBuffer(), cache: "no-store", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error("Rent evidence could not be submitted");
  return result.parse(await response.json());
}

