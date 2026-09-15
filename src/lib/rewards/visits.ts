import { z } from "zod";

const VISIT_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const VISIT_CODE_LENGTH = 12;

export const visitCheckInInput = z.object({
  code: z.string().trim().min(1).transform((value) => value.replace(/[\s-]+/g, "").toUpperCase()).refine(
    (value) => value.length === VISIT_CODE_LENGTH && [...value].every((character) => VISIT_CODE_ALPHABET.includes(character)),
    "Enter the 12-character code shown by the business.",
  ),
  idempotencyKey: z.uuid(),
}).strict();

export type VisitCheckInInput = z.infer<typeof visitCheckInInput>;

export type ConfirmedVisitCheckIn = {
  visitId: string;
  verifiedAt: string;
  perVisitPoints: number;
  bonusPoints: number;
  totalPoints: number;
  journey: {
    campaignId: string;
    partnerId: string;
    visits: number;
    target: number;
    completed: boolean;
    bonusAwarded: boolean;
  };
};

export type VisitCheckInActionState =
  | { ok: false; code: "idle" | "disabled" | "invalid" | "unauthenticated" | "denied" | "not_found" | "expired" | "conflict" | "rate_limited" | "unavailable"; message: string; idempotencyKey: string }
  | ({ ok: true; code: "confirmed"; message: string; idempotencyKey: string } & ConfirmedVisitCheckIn);

export function initialVisitCheckInState(idempotencyKey: string): VisitCheckInActionState {
  return { ok: false, code: "idle", message: "", idempotencyKey };
}

export function visitCheckInError(status: number | undefined, idempotencyKey = ""): Exclude<VisitCheckInActionState, { ok: true }> {
  if (status === 401) return { ok: false, code: "unauthenticated", message: "Please sign in again before checking in.", idempotencyKey };
  if (status === 403) return { ok: false, code: "denied", message: "Visit check-in is not available for this account yet.", idempotencyKey };
  if (status === 404) return { ok: false, code: "not_found", message: "That code was not recognised. Ask the business for a new one.", idempotencyKey };
  if (status === 410) return { ok: false, code: "expired", message: "That code has expired. Ask the business for a new one.", idempotencyKey };
  if (status === 409) return { ok: false, code: "conflict", message: "That code has already been used or this visit cannot be confirmed.", idempotencyKey };
  if (status === 429) return { ok: false, code: "rate_limited", message: "Too many attempts. Wait a moment, then try again.", idempotencyKey };
  if (status === 400 || status === 422) return { ok: false, code: "invalid", message: "Check the code and try again.", idempotencyKey };
  return { ok: false, code: "unavailable", message: "We could not confirm this visit. No points were added. Please try again.", idempotencyKey };
}
