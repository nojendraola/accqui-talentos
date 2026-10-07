import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
const timestamp = z.string().refine(value => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
});
const version = z.number().int().positive().refine(Number.isSafeInteger);
const rate = z.number().int().min(1).max(10);
const monthlyMax = z.number().int().min(100).max(3_000);
const month = z.string().regex(/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/u);

// A minimal projection of existing API-owned rows, not another award model.
// No browser body, current earning configuration or renter list DTO is proof.
const sourceSchema = z.object({
  submission: z.object({
    id: uuid, memberId: uuid, tenancyMonth: month,
    status: z.literal("verified"), decisionCode: z.literal("automatic_checks_passed"),
    decidedAt: timestamp, processorVersion: z.literal("document-ai-v1"),
    earningRuleVersion: version,
  }).strict(),
  finalDecision: z.object({
    evidenceId: uuid, memberId: uuid, source: z.literal("trusted_processor"),
    decisionStatus: z.literal("verified"), processorVersion: z.literal("document-ai-v1"),
    finalDecisionAt: timestamp,
  }).strict(),
  ledgerEntry: z.object({
    id: uuid, memberId: uuid, sourceRentEvidenceId: uuid, tenancyMonth: month,
    eventType: z.literal("rent_evidence_earn"), state: z.literal("confirmed"),
    deltaPoints: z.number().int().positive().max(3_000), campaignFundId: uuid,
    policyVersion: z.literal("rent-evidence-v1"),
    metadata: z.object({
      verification: z.literal("automatic"), processor: z.literal("document-ai-v1"),
      earningRuleVersion: version, pointsPerPound: rate, monthlyMaxPoints: monthlyMax,
    }).strict(),
  }).strict(),
  earningRule: z.object({ version, pointsPerPound: rate, monthlyMaxPoints: monthlyMax }).strict(),
}).strict();

export type VerifiedRentNoticeSource = z.infer<typeof sourceSchema>;
export type VerifiedRentNoticeEnvelope = Readonly<{
  contractVersion: 1;
  purpose: "verified_rent_notice";
  occurrenceKey: string;
  memberId: string;
  submissionId: string;
  ledgerEntryId: string;
  campaignFundId: string;
  tenancyMonth: string;
  decidedAt: string;
  finalDecisionAt: string;
  pointsAwarded: number;
  earningRule: Readonly<{ version: number; pointsPerPound: number; monthlyMaxPoints: number }>;
}>;
export type VerifiedRentNoticePreparation =
  | Readonly<{ status: "available"; envelope: VerifiedRentNoticeEnvelope }>
  | Readonly<{ status: "unavailable" }>;
const unavailable = Object.freeze({ status: "unavailable" } as const);

function plainData(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Reflect.ownKeys(value).every(key => {
    if (typeof key !== "string") return false;
    const field = Object.getOwnPropertyDescriptor(value, key);
    return !!field && "value" in field && plainData(field.value);
  });
}

/** Pure source preparation only; structural validation grants no recipient,
 * natural-person, financial or delivery authority. A future private API must
 * read these original owned rows and verify the immutable 030 receipt against
 * its lifecycle/submission before projecting it. Missing proof is unavailable.
 * Current renter DTOs have createdAt, not a decision clock, and are refused. */
export function prepareVerifiedRentNotice(value: unknown): VerifiedRentNoticePreparation {
  try {
    if (!plainData(value)) return unavailable;
    const parsed = sourceSchema.safeParse(value);
    if (!parsed.success) return unavailable;
    const { submission, finalDecision, ledgerEntry, earningRule } = parsed.data;
    if (finalDecision.evidenceId !== submission.id || finalDecision.memberId !== submission.memberId
      || ledgerEntry.sourceRentEvidenceId !== submission.id || ledgerEntry.memberId !== submission.memberId
      || ledgerEntry.tenancyMonth !== submission.tenancyMonth
      || finalDecision.finalDecisionAt < submission.decidedAt
      || submission.earningRuleVersion !== earningRule.version
      || ledgerEntry.metadata.earningRuleVersion !== earningRule.version
      || ledgerEntry.metadata.pointsPerPound !== earningRule.pointsPerPound
      || ledgerEntry.metadata.monthlyMaxPoints !== earningRule.monthlyMaxPoints
      || ledgerEntry.deltaPoints > earningRule.monthlyMaxPoints) return unavailable;

    // Explicit order: retries/reordered JSON bind the same original facts.
    // No email, name, current balance, current config or receipt issue time.
    const occurrence = [1, "verified_rent_notice", submission.memberId, submission.id,
      submission.status, submission.decisionCode, submission.decidedAt, submission.processorVersion,
      finalDecision.source, finalDecision.decisionStatus, finalDecision.finalDecisionAt,
      ledgerEntry.id, ledgerEntry.eventType, ledgerEntry.state, ledgerEntry.sourceRentEvidenceId,
      ledgerEntry.campaignFundId, ledgerEntry.policyVersion, ledgerEntry.tenancyMonth, ledgerEntry.deltaPoints,
      ledgerEntry.metadata.verification, ledgerEntry.metadata.processor,
      earningRule.version, earningRule.pointsPerPound, earningRule.monthlyMaxPoints];
    const envelope: VerifiedRentNoticeEnvelope = Object.freeze({
      contractVersion: 1, purpose: "verified_rent_notice",
      occurrenceKey: `rewards-rent-verified:${createHash("sha256").update(JSON.stringify(occurrence)).digest("hex")}`,
      memberId: submission.memberId, submissionId: submission.id, ledgerEntryId: ledgerEntry.id,
      campaignFundId: ledgerEntry.campaignFundId, tenancyMonth: submission.tenancyMonth,
      decidedAt: submission.decidedAt, finalDecisionAt: finalDecision.finalDecisionAt,
      pointsAwarded: ledgerEntry.deltaPoints, earningRule: Object.freeze({ ...earningRule }),
    });
    return Object.freeze({ status: "available", envelope });
  } catch { return unavailable; }
}
