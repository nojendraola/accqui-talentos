// Synthetic references only. No real member/evidence records or credentials.
export const memberId = "00000000-0000-4000-8000-000000000001";
export const evidenceId = "00000000-0000-4000-8000-000000000002";
export const caseId = "00000000-0000-4000-8000-000000000003";
export const requestId = "00000000-0000-4000-8000-000000000004";
export const referenceId = "00000000-0000-4000-8000-000000000005";
export const date = "2026-10-01T12:00:00.000Z";
export const privacy = { id: caseId, memberId, evidenceId, requestId, requestReference: referenceId,
  category: "objection" as const, createdAt: date, revision: 0, status: "requested" as const, deletionPermitted: false as const, events: [] };
export const challenge = { id: caseId, memberId, evidenceId, submissionStatus: "not_eligible" as const, submissionDecidedAt: date,
  explanation: "Please explain the decision.", state: "opened" as const, disposition: null, latestExplanation: null, createdAt: date, updatedAt: date };
export const event = { id: referenceId, revision: 1, expectedRevision: 0, requestId, action: "retain_with_reason" as const,
  category: "active_dispute" as const, reasonCode: "record_specific_necessity" as const, reasonReference: referenceId,
  requestReference: referenceId, operatorRef: `ep1:${"a".repeat(64)}`, recordedAt: date };
export const mutation = { operation: "privacy_request" as const, requestId, evidenceId, category: "objection" as const, requestReference: referenceId };
export const transition = { operation: "challenge_transition" as const, requestId, memberId, evidenceId, caseId, expectedUpdatedAt: date, action: "triage" as const, explanation: "Review has been assigned." };
