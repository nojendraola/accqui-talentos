import { z } from "zod";

export const evidenceHoldReasonSchema = z.enum(["dispute", "fraud_investigation", "legal_requirement"]);
export const evidenceHoldReferenceSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,159}$/);
export const evidenceHoldDateSchema = z.iso.datetime({ offset: false });
export const evidenceHoldSchema = z.object({
  id: z.uuid(), memberId: z.uuid(), evidenceId: z.uuid(), reason: evidenceHoldReasonSchema,
  owner: evidenceHoldReferenceSchema, caseRef: evidenceHoldReferenceSchema,
  createdAt: evidenceHoldDateSchema, reviewAt: evidenceHoldDateSchema,
  releasedAt: evidenceHoldDateSchema.nullable(),
}).strict();
export const evidenceHoldsListSchema = z.object({ holds: z.array(evidenceHoldSchema).max(100), hasMore: z.boolean() }).strict();
export type EvidenceHold = z.infer<typeof evidenceHoldSchema>;
export type EvidenceHoldsList = z.infer<typeof evidenceHoldsListSchema>;
const target = { memberId: z.uuid(), evidenceId: z.uuid(), requestId: z.uuid() };
export const evidenceHoldMutationSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("place"), ...target, reason: evidenceHoldReasonSchema, caseRef: evidenceHoldReferenceSchema, reviewAt: evidenceHoldDateSchema }).strict(),
  z.object({ operation: z.literal("review"), ...target, holdId: z.uuid(), reviewAt: evidenceHoldDateSchema }).strict(),
  z.object({ operation: z.literal("release"), ...target, holdId: z.uuid() }).strict(),
]);
export type EvidenceHoldMutation = z.infer<typeof evidenceHoldMutationSchema>;
export const EVIDENCE_HOLD_REASON_LABELS = {
  dispute: "Active dispute", fraud_investigation: "Fraud investigation", legal_requirement: "Legal requirement",
} as const;

/** Review dates never end a hold; only the trusted releasedAt marker does. */
export function evidenceHoldState(hold: Pick<EvidenceHold, "reviewAt" | "releasedAt">, now: number): "active" | "overdue" | "released" {
  if (hold.releasedAt !== null) return "released";
  return Date.parse(hold.reviewAt) <= now ? "overdue" : "active";
}

export type EvidenceHoldActionState = {
  status: "idle" | "done" | "failed"; message: string; requestId: string;
  uncertain?: boolean; submitted?: EvidenceHoldMutation;
};
