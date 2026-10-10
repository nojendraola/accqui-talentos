import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gateway = vi.hoisted(() => ({ submit: vi.fn() }));

vi.mock("@/lib/rewards/rent-evidence", async () => {
  class RentEvidenceError extends Error {
    code: string;
    constructor(code: string, message: string) { super(message); this.code = code; }
  }
  return {
    RentEvidenceError,
    isRentEvidenceEnabled: () => process.env.REWARDS_RENT_EVIDENCE_ENABLED === "true",
    isRentEvidenceUploadsPaused: () => process.env.REWARDS_RENT_EVIDENCE_ENABLED === "true" && process.env.REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED === "true",
    submitRentEvidence: gateway.submit,
  };
});

import { POST } from "@/app/api/rewards/rent-evidence/route";
import { RentEvidenceError } from "@/lib/rewards/rent-evidence";

const key = "2f1c6d7e-8a9b-4c0d-9e1f-203a4b5c6d7e";
const verified = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  tenancyMonth: "2026-09",
  status: "verified",
  decisionCode: "automatic_checks_passed",
  pointsAwarded: 1000,
  createdAt: "2026-09-22T10:00:00.000Z",
};

const pending = {
  ...verified,
  decisionCode: "automatic_checks_passed_pending",
};

function form(overrides: Record<string, string | null> = {}): FormData {
  const body = new FormData();
  const values: Record<string, string | null> = {
    tenancyMonth: "2026-09", paymentDate: "2026-09-01", amountPounds: "725.50",
    recipientType: "letting_agency", payerType: "self", recipientName: "Northside Lettings",
    idempotencyKey: key, ...overrides,
  };
  for (const [name, value] of Object.entries(values)) if (value !== null) body.set(name, value);
  body.set("document", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "proof.png", { type: "image/png" }));
  return body;
}

function request(body: FormData | string = form(), headers: Record<string, string> = {}): Request {
  return new Request("https://rewards.accqui.test/api/rewards/rent-evidence", {
    method: "POST",
    body,
    headers: { host: "rewards.accqui.test", origin: "https://rewards.accqui.test", "sec-fetch-site": "same-origin", "x-accqui-rewards": "1", ...headers },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-22T10:00:00Z"));
  vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "true");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("rent evidence upload route", () => {
  it("fails closed when rent evidence is disabled", async () => {
    vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "false");
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(gateway.submit).not.toHaveBeenCalled();
  });

  it.each([
    ["missing marker header", { "x-accqui-rewards": "" }],
    ["cross-site fetch metadata", { "sec-fetch-site": "cross-site" }],
    ["foreign origin", { origin: "https://evil.example" }],
  ])("refuses a %s", async (_label, headers) => {
    const response = await POST(request(form(), headers));
    expect(response.status).toBe(403);
    expect(gateway.submit).not.toHaveBeenCalled();
  });

  it("refuses an oversized declared body before parsing it", async () => {
    const response = await POST(request(form(), { "content-length": String(9 * 1024 * 1024) }));
    expect(response.status).toBe(413);
    expect(gateway.submit).not.toHaveBeenCalled();
  });

  it("returns field errors without contacting Rewards", async () => {
    const response = await POST(request(form({ paymentDate: "2027-01-01", recipientName: "" })));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(Object.keys(body.fieldErrors).sort()).toEqual(["paymentDate", "recipientName"]);
    expect(gateway.submit).not.toHaveBeenCalled();
  });

  it("requires a client idempotency key", async () => {
    const response = await POST(request(form({ idempotencyKey: null })));
    expect(response.status).toBe(400);
    expect(gateway.submit).not.toHaveBeenCalled();
  });

  it("forwards the stable key and returns renter-safe copy only", async () => {
    gateway.submit.mockResolvedValue(verified);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(gateway.submit).toHaveBeenCalledWith(expect.objectContaining({ amountPounds: 725.5, recipientName: "Northside Lettings" }), expect.any(File), key);
    const body = await response.json();
    expect(body).toEqual({ ok: true, result: expect.objectContaining({ status: "verified", pointsAwarded: 1000, label: "Evidence accepted" }) });
    expect(body.result).not.toHaveProperty("decisionCode");
  });

  it("returns an explicit pending state and never confirmed copy for a held award", async () => {
    gateway.submit.mockResolvedValue(pending);
    const response = await POST(request());
    const body = await response.json();

    expect(body.result).toEqual(expect.objectContaining({
      pointsAwarded: 1000,
      pointsState: "pending",
      label: "Evidence accepted",
      detail: "Evidence accepted. Your 1,000 points are pending and unavailable until the hold ends.",
    }));
    expect(JSON.stringify(body.result)).not.toMatch(/points (are )?confirmed|ready to spend/i);
    expect(body.result).not.toHaveProperty("decisionCode");
  });

  it.each([
    ["authentication", 401],
    ["rate_limited", 429],
    ["conflict", 409],
    ["too_large", 413],
    ["unavailable", 503],
  ])("maps %s to HTTP %i with a stable message", async (code, status) => {
    gateway.submit.mockRejectedValue(new RentEvidenceError(code as never, "internal detail"));
    const response = await POST(request());
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.message).not.toContain("internal detail");
  });

  it("treats unexpected failures as unavailable", async () => {
    gateway.submit.mockRejectedValue(new Error("socket hang up at 10.0.0.4"));
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("10.0.0.4");
  });

  describe("upload pause", () => {
    const paused = "Rent uploads are paused, so this document wasn't uploaded. If you uploaded one in the last few minutes, it was received — check your rent history.";

    it("refuses with 503 paused before reading the body or calling the Rewards API", async () => {
      vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
      const upload = request();
      const response = await POST(upload);
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      await expect(response.json()).resolves.toEqual({ ok: false, code: "paused", message: paused });
      expect(upload.bodyUsed).toBe(false);
      expect(gateway.submit).not.toHaveBeenCalled();
    });

    it("keeps the pre-launch refusal when rent evidence itself is disabled", async () => {
      vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "false");
      vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
      const response = await POST(request());
      expect(response.status).toBe(503);
      expect((await response.json()).code).toBe("disabled");
      expect(gateway.submit).not.toHaveBeenCalled();
    });

    it.each(["TRUE", "1", "yes", "false", "", " true"])("does not pause for %j", async (value) => {
      vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", value);
      gateway.submit.mockResolvedValue(verified);
      const response = await POST(request());
      expect(response.status).toBe(200);
      expect(gateway.submit).toHaveBeenCalledTimes(1);
    });

    it("maps a paused refusal from the Rewards boundary to the same paused message", async () => {
      gateway.submit.mockRejectedValue(new RentEvidenceError("paused" as never, "internal detail"));
      const response = await POST(request());
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ ok: false, code: "paused", message: paused });
    });

    it("never says a document was deleted or removed", async () => {
      vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
      const body = JSON.stringify(await (await POST(request())).json());
      expect(body).not.toMatch(/deleted|removed/i);
    });
  });
});
