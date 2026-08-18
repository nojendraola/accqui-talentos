// Tenancy Documents — outcome → wire-error mappers. SERVER-ONLY.
//
// One place, exhaustive (no `default`), so a new refusal reason fails to compile
// until its HTTP meaning is decided. The MESSAGE is always the service's own; the
// machine `details.reason` carries the closed domain reason for clients that
// branch on it. No new wire error CODE is introduced — the closed
// `API_ERROR_CODES` set covers every case.

import { ApiError } from "@/lib/api/v1/route";
import type {
  AuthorizeDocumentOutcome,
  DownloadDocumentOutcome,
  FinalizeDocumentOutcome,
  WithdrawDocumentOutcome,
} from "./document-service";

type Refusal<T> = Extract<T, { ok: false }>;

export function authorizeErrorToApi(o: Refusal<AuthorizeDocumentOutcome>): ApiError {
  switch (o.reason) {
    case "DOCUMENTS_DISABLED":
      return ApiError.featureDisabled(o.message, 503);
    case "NO_AUTHORITY":
      return ApiError.forbidden(o.message);
    case "OCCUPANCY_AMBIGUOUS":
      return new ApiError("CONFLICT", 409, o.message, { reason: "OCCUPANCY_AMBIGUOUS" });
    case "INVALID_INPUT":
      return ApiError.badRequest(o.message);
    case "TITLE_REQUIRED":
      return ApiError.badRequest(o.message, { reason: "TITLE_REQUIRED" });
    case "TITLE_TOO_LONG":
      return ApiError.badRequest(o.message, { reason: "TITLE_TOO_LONG" });
    case "FILE_TOO_LARGE":
      return ApiError.badRequest(o.message, { reason: "FILE_TOO_LARGE" });
    case "INVALID_IDEMPOTENCY_KEY":
      return ApiError.badRequest(o.message, { reason: "INVALID_IDEMPOTENCY_KEY" });
    case "QUOTA_ACTIVE_EXCEEDED":
      return new ApiError("CONFLICT", 409, o.message, { reason: "QUOTA_ACTIVE_EXCEEDED" });
    case "QUOTA_TOTAL_EXCEEDED":
      return new ApiError("CONFLICT", 409, o.message, { reason: "QUOTA_TOTAL_EXCEEDED" });
    case "SHARED_SCOPE_UNAVAILABLE":
      return new ApiError("CONFLICT", 409, o.message, { reason: "SHARED_SCOPE_UNAVAILABLE" });
    case "SUPERSEDE_NOT_FOUND":
      return ApiError.notFound(o.message);
    case "SUPERSEDE_FORBIDDEN":
      return ApiError.forbidden(o.message);
    case "SUPERSEDE_NOT_READY":
      return new ApiError("CONFLICT", 409, o.message, { reason: "SUPERSEDE_NOT_READY" });
    case "STORAGE_FAILED":
      return new ApiError("UNAVAILABLE", 503, o.message);
    case "READ_FAILED":
    case "AUTHORIZE_FAILED":
      return new ApiError("INTERNAL", 500, o.message);
  }
}

export function finalizeErrorToApi(o: Refusal<FinalizeDocumentOutcome>): ApiError {
  switch (o.reason) {
    case "DOCUMENTS_DISABLED":
      return ApiError.featureDisabled(o.message, 503);
    case "NOT_FOUND":
      return ApiError.notFound(o.message);
    case "FORBIDDEN":
      return ApiError.forbidden(o.message);
    case "NOT_FINALISABLE":
      return new ApiError("CONFLICT", 409, o.message, { reason: "NOT_FINALISABLE" });
    case "WINDOW_CLOSED":
      return new ApiError("CONFLICT", 409, o.message, { reason: "WINDOW_CLOSED" });
    case "UPLOAD_MISSING":
      return ApiError.badRequest(o.message, { reason: "UPLOAD_MISSING" });
    case "FILE_TOO_LARGE":
      return ApiError.badRequest(o.message, { reason: "FILE_TOO_LARGE" });
    case "UNSUPPORTED_MIME":
      return ApiError.badRequest(o.message, { reason: "UNSUPPORTED_MIME" });
    case "QUOTA_TOTAL_EXCEEDED":
      return new ApiError("CONFLICT", 409, o.message, { reason: "QUOTA_TOTAL_EXCEEDED" });
    case "SCAN_UNAVAILABLE":
      return new ApiError("UNAVAILABLE", 503, o.message);
    case "READ_FAILED":
    case "FINALIZE_FAILED":
      return new ApiError("INTERNAL", 500, o.message);
  }
}

export function withdrawErrorToApi(o: Refusal<WithdrawDocumentOutcome>): ApiError {
  switch (o.reason) {
    case "DOCUMENTS_DISABLED":
      return ApiError.featureDisabled(o.message, 503);
    case "NOT_FOUND":
      return ApiError.notFound(o.message);
    case "FORBIDDEN":
      return ApiError.forbidden(o.message);
    case "NOT_WITHDRAWABLE":
      return new ApiError("CONFLICT", 409, o.message, { reason: "NOT_WITHDRAWABLE" });
    case "READ_FAILED":
    case "WITHDRAW_FAILED":
      return new ApiError("INTERNAL", 500, o.message);
  }
}

export function downloadErrorToApi(o: Refusal<DownloadDocumentOutcome>): ApiError {
  switch (o.reason) {
    case "DOCUMENTS_DISABLED":
      return ApiError.featureDisabled(o.message, 503);
    case "NOT_FOUND":
      return ApiError.notFound(o.message);
    case "NOT_READY":
      return new ApiError("CONFLICT", 409, o.message, { reason: "NOT_READY" });
    case "STORAGE_FAILED":
      return new ApiError("UNAVAILABLE", 503, o.message);
    case "READ_FAILED":
      return new ApiError("INTERNAL", 500, o.message);
  }
}
