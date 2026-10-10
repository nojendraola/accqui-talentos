import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getUser: vi.fn(), getSession: vi.fn() }));
const credential = vi.hoisted(() => ({
  get: vi.fn(),
  Error: class RewardsApiCredentialError extends Error { constructor(readonly reason: string) { super(reason); } },
}));

vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({ auth }),
}));
vi.mock("@/lib/rewards/api-credential", () => ({
  RewardsApiCredentialError: credential.Error,
  rewardsApiBearerCredential: credential.get,
}));

import {
  getRentEvidenceHistory,
  isRentEvidenceUploadsPaused,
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

const MAGIC: Record<string, number[]> = {
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "application/pdf": [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31],
};
const key = "2f1c6d7e-8a9b-4c0d-9e1f-203a4b5c6d7e";

function evidenceBytes(type: string, bytes: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes);
  out.set((MAGIC[type] ?? []).slice(0, bytes));
  return out;
}

function evidence(type = "image/png", bytes = 16): File {
  return new File([evidenceBytes(type, bytes)], "rent-proof", { type });
}

beforeEach(() => {
  vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "true");
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test/base/path");
  vi.stubGlobal("fetch", fetchMock);
  credential.get.mockResolvedValue("test-token");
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

    await expect(submitRentEvidence(fields, evidence(), key)).rejects.toThrow(
      "Rent evidence is not enabled",
    );
    await expect(getRentEvidenceHistory()).resolves.toEqual([]);
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a mismatched authenticated session before contacting Rewards", async () => {
    credential.get.mockRejectedValue(new credential.Error("unauthenticated"));

    await expect(submitRentEvidence(fields, evidence(), key)).rejects.toThrow("Sign in again");
    await expect(getRentEvidenceHistory()).rejects.toThrow("Sign in again");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["image/jpeg", "image/png", "application/pdf"])(
    "accepts %s and constructs a bounded authenticated request",
    async (type) => {
      fetchMock.mockResolvedValue(Response.json(submission));
      const file = evidence(type, 16);

      await expect(submitRentEvidence(fields, file, key)).resolves.toEqual(submission);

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
      expect((options.headers as Record<string, string>)["idempotency-key"]).toBe(key);
      expect(new Uint8Array(options.body as Uint8Array)).toEqual(evidenceBytes(type, 16));
    },
  );

  it.each([
    ["unsupported type", "text/plain", 3],
    ["empty file", "image/png", 0],
    ["file over 8 MB", "application/pdf", 8 * 1024 * 1024 + 1],
  ])("rejects an %s before authentication or transport", async (_label, type, bytes) => {
    await expect(submitRentEvidence(fields, evidence(type, bytes), key)).rejects.toThrow(
      "Choose a JPG, PNG or PDF under 8 MB",
    );
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects malformed successful submission responses", async () => {
    fetchMock.mockResolvedValue(Response.json({ ...submission, pointsAwarded: -1 }));

    await expect(submitRentEvidence(fields, evidence(), key)).rejects.toThrow();
  });

  it("reuses the caller's idempotency key on a retry of the same payload", async () => {
    fetchMock.mockImplementation(async () => Response.json(submission));
    await submitRentEvidence(fields, evidence(), key);
    await submitRentEvidence(fields, evidence(), key);
    const keys = fetchMock.mock.calls.map(([, options]) => (options as RequestInit & { headers: Record<string, string> }).headers["idempotency-key"]);
    expect(keys).toEqual([key, key]);
  });

  it("rejects a document whose bytes do not match its declared type", async () => {
    const disguised = new File([evidenceBytes("application/pdf", 16)], "rent.png", { type: "image/png" });
    await expect(submitRentEvidence(fields, disguised, key)).rejects.toMatchObject({ code: "invalid_file" });
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a malformed idempotency key before transport", async () => {
    await expect(submitRentEvidence(fields, evidence(), "not-a-key")).rejects.toMatchObject({ code: "invalid_file" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [401, "authentication"],
    [409, "conflict"],
    [413, "too_large"],
    [429, "rate_limited"],
    [415, "invalid_file"],
    [503, "unavailable"],
  ])("classifies downstream %i as %s without exposing the body", async (status, code) => {
    fetchMock.mockResolvedValue(new Response("private downstream detail", { status }));
    const failure = await submitRentEvidence(fields, evidence(), key).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code });
    expect(String((failure as Error).message)).not.toContain("private");
  });

  it("classifies a transport failure as unavailable", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(submitRentEvidence(fields, evidence(), key)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("maps a non-successful submission to a stable error", async () => {
    fetchMock.mockResolvedValue(new Response("private downstream detail", { status: 422 }));

    await expect(submitRentEvidence(fields, evidence(), key)).rejects.toThrow(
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

  describe("upload pause", () => {
    it.each([
      [{ REWARDS_RENT_EVIDENCE_ENABLED: "true", REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED: "true" }, true],
      [{ REWARDS_RENT_EVIDENCE_ENABLED: "true" }, false],
      [{ REWARDS_RENT_EVIDENCE_ENABLED: "true", REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED: "TRUE" }, false],
      [{ REWARDS_RENT_EVIDENCE_ENABLED: "true", REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED: "1" }, false],
      [{ REWARDS_RENT_EVIDENCE_ENABLED: "true", REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED: " true" }, false],
      [{ REWARDS_RENT_EVIDENCE_ENABLED: "true", REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED: "false" }, false],
      [{ REWARDS_RENT_EVIDENCE_ENABLED: "false", REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED: "true" }, false],
      [{ REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED: "true" }, false],
    ])("parses %j as paused=%s (exact \"true\" only, and only when enabled)", (env, expected) => {
      expect(isRentEvidenceUploadsPaused(env)).toBe(expected);
    });

    it("refuses a submission while paused without authenticating or contacting Rewards", async () => {
      vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
      await expect(submitRentEvidence(fields, evidence(), key)).rejects.toMatchObject({ code: "paused" });
      expect(credential.get).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("keeps history readable while paused", async () => {
      vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
      fetchMock.mockResolvedValue(Response.json({ items: [submission] }));
      await expect(getRentEvidenceHistory()).resolves.toEqual([submission]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("maps the API's 503 web_write_unavailable (rent capability removed) to paused", async () => {
      fetchMock.mockResolvedValue(Response.json({ code: "web_write_unavailable", message: "private downstream detail" }, { status: 503 }));
      const failure = await submitRentEvidence(fields, evidence(), key).catch((error: unknown) => error);
      expect(failure).toMatchObject({ code: "paused" });
      expect(String((failure as Error).message)).not.toContain("private");
    });

    it.each([
      [503, { code: "service_unavailable" }, "unavailable"],
      [503, { code: "WEB_WRITE_UNAVAILABLE" }, "unavailable"],
      [409, { code: "web_write_unavailable" }, "conflict"],
      [401, { code: "web_write_unavailable" }, "authentication"],
    ])("leaves other downstream %i %j mapped to %s", async (status, body, code) => {
      fetchMock.mockResolvedValue(Response.json(body, { status }));
      await expect(submitRentEvidence(fields, evidence(), key)).rejects.toMatchObject({ code });
    });
  });
});
