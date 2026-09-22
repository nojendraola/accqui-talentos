import { z } from "zod";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const reserveInput = z.object({
  offerId: uuid,
  quoteToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  idempotencyKey: uuid,
});

export const revealInput = z.object({ redemptionId: uuid });

export type ReserveActionState =
  | { status: "idle"; idempotencyKey: string }
  | { status: "failed"; idempotencyKey: string; message: string; retryable: boolean; refreshQuote?: boolean };

export type RevealActionState =
  | { status: "idle" }
  | { status: "revealed"; code: string; voucherExpiresAt: string; revealedAt: number }
  | { status: "failed"; message: string; retryable: boolean; expired?: boolean };

export function initialReserveState(idempotencyKey: string): ReserveActionState {
  return { status: "idle", idempotencyKey };
}
