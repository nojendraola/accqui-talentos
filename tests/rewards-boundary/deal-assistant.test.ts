import { describe, expect, it, vi } from "vitest";

import {
  buildDealAnalysisPrompt,
  isDealAssistantEnabled,
  normalizeDealAnalysis,
} from "@/lib/rewards/deal-assistant";
import {
  analyzeDealWithGemini,
  DEAL_ASSISTANT_GEMINI_LOCATION,
  DEAL_ASSISTANT_GEMINI_MODEL,
  DealAssistantUnavailableError,
  type DealAssistantGeminiTransport,
} from "@/lib/rewards/deal-assistant-gemini";

const completeProviderResult = {
  title: "Weekday dining discount",
  description: "Save on the whole menu.",
  type: "discount",
  discountPercent: 25,
  pointsBonus: null,
  cashbackPence: null,
  pointsCost: null,
  validFrom: "2026-09-23",
  validTo: "2026-10-22",
  maxRedemptions: 30,
  redemptionLimitPerMember: 1,
  voucherValidityMinutes: 10,
  terms: "Valid Sunday through Thursday.",
  eligibleDays: ["sunday", "monday", "tuesday", "wednesday", "thursday"],
  warnings: [],
  confidence: 0.92,
};

describe("deal assistant domain", () => {
  it("is default-off and enables only for the exact true value", () => {
    expect(isDealAssistantEnabled({})).toBe(false);
    expect(isDealAssistantEnabled({ REWARDS_DEAL_ASSISTANT_ENABLED: "TRUE" })).toBe(false);
    expect(isDealAssistantEnabled({ REWARDS_DEAL_ASSISTANT_ENABLED: "true" })).toBe(true);
  });

  it("builds a bounded data-only prompt that forbids inferred points and publishing", () => {
    const prompt = buildDealAnalysisPrompt({
      rawDeal: "25% off Sunday to Thursday for 30 days",
      analysisDate: "2026-09-23",
    });
    expect(prompt).toContain("<partner_deal>");
    expect(prompt).toContain("pointsCost; it must always be null");
    expect(prompt).toContain("Do not publish");
    expect(prompt).toContain("without an explicit start date does not establish validFrom or validTo");
    expect(prompt).toContain("2026-09-23");
    expect(() => buildDealAnalysisPrompt({ rawDeal: " ", analysisDate: "2026-09-23" })).toThrow();
    expect(() => buildDealAnalysisPrompt({ rawDeal: "deal", analysisDate: "23/09/2026" })).toThrow();
  });

  it("normalises form fields, weekday order and leaves unknown values null", () => {
    expect(normalizeDealAnalysis({
      ...completeProviderResult,
      description: "  Save   on the whole menu.  ",
      validTo: null,
      eligibleDays: ["Thursday", "monday", "monday", "noday"],
    })).toMatchObject({
      description: "Save on the whole menu.",
      validTo: null,
      pointsCost: null,
      eligibleDays: ["monday", "thursday"],
      warnings: expect.arrayContaining([
        "One or more unrecognised eligible days were omitted.",
        "The valid-to date is unknown and needs review.",
      ]),
    });
  });

  it("never accepts a model-selected points cost", () => {
    const result = normalizeDealAnalysis({ ...completeProviderResult, pointsCost: 400 });
    expect(result.pointsCost).toBeNull();
    expect(result.warnings).toContain("Points cost was left blank because Accqui must decide it, not AI.");
  });
});

describe("Vertex Gemini deal adapter", () => {
  it("pins the required model and region", () => {
    expect(DEAL_ASSISTANT_GEMINI_MODEL).toBe("gemini-3.5-flash");
    expect(DEAL_ASSISTANT_GEMINI_LOCATION).toBe("europe-west2");
  });

  it("fails closed before calling the provider when disabled", async () => {
    const transport: DealAssistantGeminiTransport = { generate: vi.fn() };
    await expect(analyzeDealWithGemini(
      { rawDeal: "25% off", analysisDate: "2026-09-23" },
      { env: {}, transport },
    )).rejects.toMatchObject({ code: "DISABLED" });
    expect(transport.generate).not.toHaveBeenCalled();
  });

  it("returns a provider-neutral normalized draft", async () => {
    const transport: DealAssistantGeminiTransport = {
      generate: vi.fn().mockResolvedValue({
        text: JSON.stringify(completeProviderResult), candidates: [{ finishReason: "STOP" }],
      }),
    };
    const result = await analyzeDealWithGemini(
      { rawDeal: "25% off Sunday to Thursday for 30 days", analysisDate: "2026-09-23" },
      { env: { REWARDS_DEAL_ASSISTANT_ENABLED: "true" }, transport },
    );
    expect(result).toMatchObject({ type: "discount", discountPercent: 25, pointsCost: null });
    expect(transport.generate).toHaveBeenCalledOnce();
    expect(vi.mocked(transport.generate).mock.calls[0]?.[0]).toContain("<partner_deal>");
  });

  it("maps malformed model output to a generic error without exposing it", async () => {
    const transport: DealAssistantGeminiTransport = {
      generate: vi.fn().mockResolvedValue({ text: "raw private model output", candidates: [{ finishReason: "STOP" }] }),
    };
    const error = await analyzeDealWithGemini(
      { rawDeal: "10% off", analysisDate: "2026-09-23" },
      { env: { REWARDS_DEAL_ASSISTANT_ENABLED: "true" }, transport },
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DealAssistantUnavailableError);
    expect(error).toMatchObject({ code: "INVALID_RESPONSE", message: "Deal analysis is currently unavailable." });
    expect(String(error)).not.toContain("private model output");
  });

  it("rejects truncated or refused responses before parsing model text", async () => {
    const transport: DealAssistantGeminiTransport = {
      generate: vi.fn().mockResolvedValue({
        text: JSON.stringify(completeProviderResult), candidates: [{ finishReason: "MAX_TOKENS" }],
      }),
    };
    await expect(analyzeDealWithGemini(
      { rawDeal: "10% off", analysisDate: "2026-09-23" },
      { env: { REWARDS_DEAL_ASSISTANT_ENABLED: "true" }, transport },
    )).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("aborts a stalled request at the configured timeout", async () => {
    vi.useFakeTimers();
    const transport: DealAssistantGeminiTransport = {
      generate: vi.fn((_prompt, signal) => new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      })),
    };
    const pending = analyzeDealWithGemini(
      { rawDeal: "10% off", analysisDate: "2026-09-23" },
      { env: { REWARDS_DEAL_ASSISTANT_ENABLED: "true" }, transport, timeoutMs: 25 },
    );
    const rejection = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(25);
    await rejection;
    vi.useRealTimers();
  });
});
