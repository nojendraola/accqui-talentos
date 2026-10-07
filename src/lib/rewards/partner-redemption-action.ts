import { z } from "zod";

export const partnerRedemptionInput = z.object({
  partnerId: z.uuid(),
  locationId: z.uuid(),
  code: z.string().trim().min(8).max(64),
  idempotencyKey: z.uuid(),
});

export type PartnerRedemptionActionState = {
  ok: boolean;
  code: "idle" | "disabled" | "invalid" | "authentication" | "forbidden" | "unavailable" | "redeemed";
  message: string;
  idempotencyKey: string;
  uncertain?: boolean;
  receipt?: { offerTitle: string; pointsCost: number; memberRef: string; redeemedAt: string };
};

export function initialPartnerRedemptionState(idempotencyKey: string): PartnerRedemptionActionState {
  return { ok: false, code: "idle", message: "", idempotencyKey };
}
