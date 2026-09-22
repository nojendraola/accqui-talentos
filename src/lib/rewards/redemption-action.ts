import { z } from "zod";

export const redemptionInput = z.object({
  offerId: z.string().uuid(),
  idempotencyKey: z.string().uuid(),
});

export type RedemptionActionState = {
  ok: boolean;
  code: "idle" | "disabled" | "invalid" | "unavailable" | "insufficient" | "revealed";
  message: string;
  idempotencyKey: string;
  voucher?: {
    partnerName: string;
    title: string;
    pointsCost: number;
    code: string;
    expiresAt: string;
  };
};

export function initialRedemptionState(idempotencyKey: string): RedemptionActionState {
  return { ok: false, code: "idle", message: "", idempotencyKey };
}
