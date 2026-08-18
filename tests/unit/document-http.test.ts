import { describe, expect, it } from "vitest";

import {
  authorizeErrorToApi,
  downloadErrorToApi,
  finalizeErrorToApi,
  withdrawErrorToApi,
} from "@/lib/property/document-http";

// The exhaustive switches guarantee compile-time completeness, not the chosen
// HTTP status. A mis-map is a real contract bug (e.g. NOT_READY→404 would be the
// existence oracle the download path exists to avoid, or DOCUMENTS_DISABLED→500
// instead of 503). Pin every reason → {code, status, details.reason}.

function r(reason: string) {
  return { ok: false as const, reason: reason as never, message: "msg" };
}

describe("authorizeErrorToApi", () => {
  const cases: Array<[string, string, number, string | undefined]> = [
    ["DOCUMENTS_DISABLED", "FEATURE_DISABLED", 503, undefined],
    ["NO_AUTHORITY", "FORBIDDEN", 403, undefined],
    ["OCCUPANCY_AMBIGUOUS", "CONFLICT", 409, "OCCUPANCY_AMBIGUOUS"],
    ["INVALID_INPUT", "BAD_REQUEST", 400, undefined],
    ["TITLE_REQUIRED", "BAD_REQUEST", 400, "TITLE_REQUIRED"],
    ["TITLE_TOO_LONG", "BAD_REQUEST", 400, "TITLE_TOO_LONG"],
    ["FILE_TOO_LARGE", "BAD_REQUEST", 400, "FILE_TOO_LARGE"],
    ["INVALID_IDEMPOTENCY_KEY", "BAD_REQUEST", 400, "INVALID_IDEMPOTENCY_KEY"],
    ["QUOTA_ACTIVE_EXCEEDED", "CONFLICT", 409, "QUOTA_ACTIVE_EXCEEDED"],
    ["QUOTA_TOTAL_EXCEEDED", "CONFLICT", 409, "QUOTA_TOTAL_EXCEEDED"],
    ["SHARED_SCOPE_UNAVAILABLE", "CONFLICT", 409, "SHARED_SCOPE_UNAVAILABLE"],
    ["SUPERSEDE_NOT_FOUND", "NOT_FOUND", 404, undefined],
    ["SUPERSEDE_FORBIDDEN", "FORBIDDEN", 403, undefined],
    ["SUPERSEDE_NOT_READY", "CONFLICT", 409, "SUPERSEDE_NOT_READY"],
    ["STORAGE_FAILED", "UNAVAILABLE", 503, undefined],
    ["READ_FAILED", "INTERNAL", 500, undefined],
    ["AUTHORIZE_FAILED", "INTERNAL", 500, undefined],
  ];
  it.each(cases)("%s → %s %d", (reason, code, status, detail) => {
    const e = authorizeErrorToApi(r(reason));
    expect(e.code).toBe(code);
    expect(e.status).toBe(status);
    expect(e.details?.reason).toBe(detail);
  });
});

describe("finalizeErrorToApi", () => {
  const cases: Array<[string, string, number]> = [
    ["DOCUMENTS_DISABLED", "FEATURE_DISABLED", 503],
    ["NOT_FOUND", "NOT_FOUND", 404],
    ["FORBIDDEN", "FORBIDDEN", 403],
    ["NOT_FINALISABLE", "CONFLICT", 409],
    ["WINDOW_CLOSED", "CONFLICT", 409],
    ["UPLOAD_MISSING", "BAD_REQUEST", 400],
    ["FILE_TOO_LARGE", "BAD_REQUEST", 400],
    ["UNSUPPORTED_MIME", "BAD_REQUEST", 400],
    ["QUOTA_TOTAL_EXCEEDED", "CONFLICT", 409],
    ["SCAN_UNAVAILABLE", "UNAVAILABLE", 503],
    ["READ_FAILED", "INTERNAL", 500],
    ["FINALIZE_FAILED", "INTERNAL", 500],
  ];
  it.each(cases)("%s → %s %d", (reason, code, status) => {
    const e = finalizeErrorToApi(r(reason));
    expect(e.code).toBe(code);
    expect(e.status).toBe(status);
  });
});

describe("downloadErrorToApi — the no-oracle contract", () => {
  it("maps NOT_READY to 409 (never 404) and NOT_FOUND to 404", () => {
    expect(downloadErrorToApi(r("NOT_READY"))).toMatchObject({ code: "CONFLICT", status: 409 });
    expect(downloadErrorToApi(r("NOT_FOUND"))).toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(downloadErrorToApi(r("DOCUMENTS_DISABLED"))).toMatchObject({ code: "FEATURE_DISABLED", status: 503 });
    expect(downloadErrorToApi(r("STORAGE_FAILED"))).toMatchObject({ code: "UNAVAILABLE", status: 503 });
    expect(downloadErrorToApi(r("READ_FAILED"))).toMatchObject({ code: "INTERNAL", status: 500 });
  });
});

describe("withdrawErrorToApi", () => {
  it("maps each reason to the right status", () => {
    expect(withdrawErrorToApi(r("DOCUMENTS_DISABLED"))).toMatchObject({ code: "FEATURE_DISABLED", status: 503 });
    expect(withdrawErrorToApi(r("NOT_FOUND"))).toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(withdrawErrorToApi(r("FORBIDDEN"))).toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(withdrawErrorToApi(r("NOT_WITHDRAWABLE"))).toMatchObject({ code: "CONFLICT", status: 409 });
    expect(withdrawErrorToApi(r("WITHDRAW_FAILED"))).toMatchObject({ code: "INTERNAL", status: 500 });
  });
});
