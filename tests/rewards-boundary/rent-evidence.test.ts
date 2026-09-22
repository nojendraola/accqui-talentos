import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({ auth }),
}));

import {
  getRentEvidenceHistory,
  submitRentEvidence,
  type RentEvidenceResult,
} from "@/lib/rewards/rent-evidence";

const fetchMock = vi.fn();
const memberId = "member-a";
const submissionId = "550e8400-e29b-41d4-a716-446655440000";
const fields = {
  tenancyMonth: "2026-09",
  paymentDate: "2026-09-01",
  amountPounds: 975.555,
  recipientType: "student_accommodation" as const,
  payerType: "parent_or_sponsor" as const,
  recipientName: "Accqui Student Housing",
};
const submission: RentEvidenceResult = {
  id: submissionId,
  tenancyMonth: "2026-09",
  status: "verified",
  decisionCode: "eligible_rent_confirmed",
  pointsAwarded: 1_000,
  createdAt: "2026-09-22T10:00:00.000Z",
};

function evidence(type = "image/png", bytes = 3): File {
  return new File([new Uint8Array(bytes)], "rent-proof", { type });
}

beforeEach(() => {
  vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test/base/path");
  vi.stubGlobal("fetch", fetchMock);
  auth.getUser.mockResolvedValue({
    data: { user: { id: memberId, is_anonymous: false } },
    error: null,
  });
  auth.getSession.mockResolvedValue({
    data: { session: { user: { id: memberId }, access_token: "test-token" } },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("rent evidence boundary", () => {
  it("fails closed for submissions and returns no history when disabled", async () => {
    vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "false");

    await expect(submitRentEvidence(fields, evidence())).rejects.toThrow(
      "Rent evidence is not enabled",
    );
    await expect(getRentEvidenceHistory()).resolves.toEqual([]);
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a mismatched authenticated session before contacting Rewards", async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { user: { id: "member-b" }, access_token: "test-token" } },
      error: null,
    });

    await expect(submitRentEvidence(fields, evidence())).rejects.toThrow("Sign in again");
    await expect(getRentEvidenceHistory()).rejects.toThrow("Sign in again");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["image/jpeg", "image/png", "application/pdf"])(
    "accepts %s and constructs a bounded authenticated request",
    async (type) => {
      fetchMock.mockResolvedValue(Response.json(submission));
      const file = evidence(type, 4);

      await expect(submitRentEvidence(fields, file)).resolves.toEqual(submission);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://rewards.example.test/v1/rent/evidence-submissions");
      expect(options).toMatchObject({
        method: "POST",
        cache: "no-store",
        headers: {
          authorization: "Bearer test-token",
          "content-type": type,
          "x-rent-tenancy-month": "2026-09",
          "x-rent-payment-date": "2026-09-01",
          "x-rent-amount-pence": "97556",
          "x-rent-recipient-type": "student_accommodation",
          "x-rent-payer-type": "parent_or_sponsor",
          "x-rent-recipient-name": "Accqui Student Housing",
        },
      });
      expect((options.headers as Record<string, string>)["idempotency-key"]).toMatch(
        /^[0-9a-f-]{36}$/i,
      );
      expect(new Uint8Array(options.body as ArrayBuffer)).toEqual(new Uint8Array(4));
    },
  );

  it.each([
    ["unsupported type", "text/plain", 3],
    ["empty file", "image/png", 0],
    ["file over 8 MB", "application/pdf", 8 * 1024 * 1024 + 1],
  ])("rejects an %s before authentication or transport", async (_label, type, bytes) => {
    await expect(submitRentEvidence(fields, evidence(type, bytes))).rejects.toThrow(
      "Choose a JPG, PNG or PDF under 8 MB",
    );
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects malformed successful submission responses", async () => {
    fetchMock.mockResolvedValue(Response.json({ ...submission, pointsAwarded: -1 }));

    await expect(submitRentEvidence(fields, evidence())).rejects.toThrow();
  });

  it("maps a non-successful submission to a stable error", async () => {
    fetchMock.mockResolvedValue(new Response("private downstream detail", { status: 422 }));

    await expect(submitRentEvidence(fields, evidence())).rejects.toThrow(
      "Rent evidence could not be submitted",
    );
  });

  it("parses bounded history and discards unrecognised fields", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ items: [{ ...submission, internalReviewNote: "do not expose" }] }),
    );

    await expect(getRentEvidenceHistory()).resolves.toEqual([submission]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://rewards.example.test/v1/rent/evidence-submissions",
      expect.objectContaining({
        cache: "no-store",
        headers: { authorization: "Bearer test-token", accept: "application/json" },
      }),
    );
  });

  it("rejects malformed history responses", async () => {
    fetchMock.mockResolvedValue(Response.json({ items: [{ ...submission, status: "approved" }] }));

    await expect(getRentEvidenceHistory()).rejects.toThrow();
  });

  it("maps a non-successful history response to a stable error", async () => {
    fetchMock.mockResolvedValue(new Response("private downstream detail", { status: 503 }));

    await expect(getRentEvidenceHistory()).rejects.toThrow(
      "Rent evidence history is unavailable",
    );
  });
});
