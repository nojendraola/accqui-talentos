import { z } from "zod";

export type EvidenceCaseKind = "privacy" | "challenge";
export const caseUuid = z.string().length(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i).transform((id) => id.toLowerCase());
export const caseDate = z.string().max(24).refine((date) => Number.isFinite(Date.parse(date)) && new Date(date).toISOString() === date);
export const privacyCategory = z.enum(["no_longer_necessary", "withdrawn_basis", "objection", "unlawful_processing", "other_individual_request"]);
export const privacyDecision = z.enum(["request_more_information", "retain_with_reason", "approve_erasure"]);
export const privacyResponse = z.enum(["information_provided", "appeal_requested"]);
const assessmentCategory = z.enum(["information_required", "legal_requirement", "active_dispute", "fraud_investigation", "necessary_processing", "individual_erasure"]);
const reasonCode = z.enum(["scope_confirmation_required", "assessment_material_required", "record_specific_necessity", "record_specific_erasure_approved"]);
const privacyStatus = z.enum(["requested", ...privacyDecision.options, ...privacyResponse.options]);
const revision = z.number().int().min(0).max(100);
export const privacySummarySchema = z.object({
  id: caseUuid, memberId: caseUuid, evidenceId: caseUuid, requestId: caseUuid, requestReference: caseUuid,
  category: privacyCategory, createdAt: caseDate, revision, status: privacyStatus, deletionPermitted: z.literal(false),
}).strict();
function coherentAssessment(value: { decision: string; category: string; reasonCode: string }) {
  return value.decision === "request_more_information" ? value.category === "information_required" && ["scope_confirmation_required", "assessment_material_required"].includes(value.reasonCode)
    : value.decision === "retain_with_reason" ? ["legal_requirement", "active_dispute", "fraud_investigation", "necessary_processing"].includes(value.category) && value.reasonCode === "record_specific_necessity"
    : value.decision === "approve_erasure" && value.category === "individual_erasure" && value.reasonCode === "record_specific_erasure_approved";
}
const eventSchema = z.object({ id: caseUuid, revision: revision.refine((n) => n > 0), expectedRevision: revision.refine((n) => n < 100),
  requestId: caseUuid, action: z.enum([...privacyDecision.options, ...privacyResponse.options]), category: assessmentCategory.nullable(),
  reasonCode: reasonCode.nullable(), reasonReference: caseUuid.nullable(), requestReference: caseUuid,
  operatorRef: z.string().regex(/^ep1:[0-9a-f]{64}$/).nullable(), recordedAt: caseDate,
}).strict().refine((event) => privacyResponse.options.includes(event.action as z.infer<typeof privacyResponse>)
  ? event.category === null && event.reasonCode === null && event.reasonReference === null && event.operatorRef === null
  : event.category !== null && event.reasonCode !== null && event.reasonReference !== null && event.operatorRef !== null
    && coherentAssessment({ decision: event.action, category: event.category, reasonCode: event.reasonCode }));
export const privacyCaseSchema = privacySummarySchema.extend({ events: z.array(eventSchema).max(100) }).strict().refine((item) =>
  item.revision === item.events.length && item.status === (item.events.at(-1)?.action ?? "requested")
  && item.events.every((event, index) => event.revision === index + 1 && event.expectedRevision === index));
export type PrivacyCase = z.infer<typeof privacyCaseSchema>;
export type PrivacySummary = z.infer<typeof privacySummarySchema>;

export const caseExplanation = z.string().min(10).max(1000).refine((text) => text.trim() === text
  && !/[\u0000-\u001f\u007f<>]|(?:https?:|gs:)\/\/|rent-evidence\//i.test(text));
export const challengeDisposition = z.enum(["explained", "no_change", "reverification_recommended"]);
export const challengeSchema = z.object({ id: caseUuid, memberId: caseUuid, evidenceId: caseUuid,
  submissionStatus: z.enum(["more_information_required", "not_eligible", "verified"]), submissionDecidedAt: caseDate,
  explanation: caseExplanation, state: z.enum(["opened", "triaged", "information_requested", "resolved"]),
  disposition: challengeDisposition.nullable(), latestExplanation: caseExplanation.nullable(), createdAt: caseDate, updatedAt: caseDate,
}).strict().refine((item) => (item.state === "resolved") === (item.disposition !== null)
  && (item.state === "opened" ? item.latestExplanation === null : item.latestExplanation !== null));
export type RentChallenge = z.infer<typeof challengeSchema>;

const target = { evidenceId: caseUuid, caseId: caseUuid };
const request = { requestId: caseUuid };
export const caseMutationSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("privacy_request"), ...request, evidenceId: caseUuid, category: privacyCategory, requestReference: caseUuid }).strict(),
  z.object({ operation: z.literal("privacy_response"), ...request, ...target, expectedRevision: revision.refine((n) => n < 100), action: privacyResponse, requestReference: caseUuid }).strict(),
  z.object({ operation: z.literal("privacy_assessment"), ...request, ...target, memberId: caseUuid, expectedRevision: revision.refine((n) => n < 100),
    decision: privacyDecision, category: assessmentCategory, reasonCode, reasonReference: caseUuid, requestReference: caseUuid }).strict().refine(coherentAssessment),
  z.object({ operation: z.literal("challenge_open"), ...request, evidenceId: caseUuid, explanation: caseExplanation }).strict(),
  z.object({ operation: z.literal("challenge_transition"), ...request, ...target, memberId: caseUuid, expectedUpdatedAt: caseDate,
    action: z.enum(["triage", "request_information", "resolve"]), explanation: caseExplanation, disposition: challengeDisposition.optional(),
  }).strict().refine((value) => value.action === "resolve" ? value.disposition !== undefined : value.disposition === undefined),
]);
export type CaseMutation = z.infer<typeof caseMutationSchema>;
export const caseActionStateSchema = z.object({ status: z.enum(["idle", "done", "failed"]), message: z.string().max(500), requestId: caseUuid,
  uncertain: z.boolean().optional(), submitted: caseMutationSchema.optional(), caseLink: z.string().max(300).regex(/^\/(?:app\/rent\/cases|admin\/rewards\/(?:privacy-cases|rent-challenges))\?[a-zA-Z0-9=&-]+$/).optional(),
}).strict();
export type CaseActionState = z.infer<typeof caseActionStateSchema>;
export const caseKind = (mutation: CaseMutation): EvidenceCaseKind => mutation.operation.startsWith("privacy_") ? "privacy" : "challenge";
export const isAdminCaseMutation = (mutation: CaseMutation) => mutation.operation === "privacy_assessment" || mutation.operation === "challenge_transition";
export function caseLabel(value: string): string { return value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase()); }
export function caseLink(kind: EvidenceCaseKind, item: { id: string; evidenceId: string; memberId: string }, admin = false): string {
  const query = new URLSearchParams(admin ? { memberId: item.memberId, evidenceId: item.evidenceId, caseId: item.id }
    : kind === "privacy" ? { privacyEvidenceId: item.evidenceId, privacyCaseId: item.id } : { challengeCaseId: item.id });
  return `${admin ? `/admin/rewards/${kind === "privacy" ? "privacy-cases" : "rent-challenges"}` : "/app/rent/cases"}?${query}`;
}
