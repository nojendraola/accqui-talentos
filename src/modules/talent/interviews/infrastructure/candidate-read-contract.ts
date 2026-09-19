import "server-only";

export type CandidateInterviewReadOperation = "BOOKING_PAGE" | "CALENDAR";

export type CandidateInterviewReadErrorCode =
  | "CANDIDATE_READ_CONFIGURATION_INVALID"
  | "CANDIDATE_READ_CAPABILITY_INVALID"
  | "CANDIDATE_READ_TRANSACTION_FAILED"
  | "CANDIDATE_READ_TRANSACTION_ROLE_UNSAFE"
  | "CANDIDATE_READ_CAPABILITY_CONTEXT_REJECTED"
  | "CANDIDATE_READ_CAPABILITY_CONTEXT_LEAK"
  | "CANDIDATE_READ_TARGET_RESPONSE_INVALID";

export class CandidateInterviewReadError extends Error {
  constructor(
    readonly code: CandidateInterviewReadErrorCode,
    cause?: unknown,
  ) {
    super("The candidate interview read failed.", { cause });
    this.name = "CandidateInterviewReadError";
  }
}
