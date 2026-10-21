import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ provider: vi.fn(), construct: vi.fn(), render: vi.fn(), record: vi.fn() }));
vi.mock("resend", () => ({ Resend: class {
  constructor() { mocks.construct(); }
  emails = { send: mocks.provider };
} }));
vi.mock("@/lib/messaging", () => ({ messagingRepository: () => ({ recordSend: mocks.record }) }));
vi.mock("@/lib/email/template-loader", () => ({ renderWithOverrides: mocks.render }));
import * as dispatch from "@/lib/messaging/marketing-dispatch";
import { sendBetaInvite, sendByTemplateKey, sendHeardEdition, sendTemplateWithResult, sendWaitlistWelcome } from "@/lib/email/resend";
import { createRewardsCampaignProducer } from "@/lib/messaging/rewards-campaign-producer";

const recipient = "synthetic@example.test";
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("REWARDS_MARKETING_ENABLED", "false"); vi.stubEnv("RESEND_API_KEY", "synthetic-not-a-provider-key");
  mocks.record.mockResolvedValue(undefined); mocks.provider.mockResolvedValue({ data: { id: "synthetic-acceptance" }, error: null });
  mocks.render.mockResolvedValue({ subject: "Synthetic", text: "Synthetic content", html: "<p>Synthetic</p>" });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("direct sender shares marketing authority (mocked provider, no sending/auth/DB proof)", () => {
  it("checked-in policy review still blocks the new producer even with requested gates true", async () => {
    vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "identity-platform"); vi.stubEnv("REWARDS_MARKETING_ENABLED", "true");
    vi.stubEnv("REWARDS_CAMPAIGN_PRODUCER_ENABLED", "true"); vi.stubEnv("REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED", "true");
    const authorize = vi.fn(); const enqueue = vi.fn();
    expect(await createRewardsCampaignProducer({ authorize, enqueue }).preview({ recipient: { memberId: "synthetic", uid: "synthetic" },
      draft: { subject: "Synthetic", heading: "Synthetic", message: "Synthetic" } })).toEqual({ status: "refused", code: "campaign_disabled" });
    expect(authorize).not.toHaveBeenCalled(); expect(enqueue).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("generic direct sender cannot bypass disabled marketing, and logs failure not a send", async () => {
    expect(await sendByTemplateKey("heard-edition", recipient, { reviewed: true, consent: true })).toEqual({ outcome: "refused", code: "marketing_disabled" });
    expect(mocks.render).not.toHaveBeenCalled(); expect(mocks.construct).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: "marketing_disabled" }));
  });
  it("result-returning direct sender refuses with finite generic output", async () => {
    expect(await sendTemplateWithResult("beta-invite", recipient, {})).toEqual({ outcome: "failed", error: "Email delivery is not permitted." });
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("named inline marketing and unreviewed mixed-content wrappers cannot bypass", async () => {
    await expect(sendHeardEdition(recipient, { number: 1, title: "Synthetic edition", url: "https://rewards.example.test/heard" })).rejects.toThrow("not permitted");
    await expect(sendBetaInvite(recipient, "https://rewards.example.test/invitation")).rejects.toThrow("not permitted");
    await expect(sendWaitlistWelcome(recipient)).rejects.toThrow("not permitted");
    expect(mocks.provider).not.toHaveBeenCalled(); expect(mocks.construct).not.toHaveBeenCalled();
  });
  it("essential voucher/account messages remain independent", async () => {
    for (const key of ["offer-vouchers", "password-reset", "verify-email"] as const) {
      expect(await sendByTemplateKey(key, recipient, {})).toBe("sent");
    }
    expect(mocks.provider).toHaveBeenCalledTimes(3);
    expect(mocks.record.mock.calls.every(([record]) => record.status === "sent")).toBe(true);
  });
  it("the archived ticket template stops before rendering, logging or provider construction", async () => {
    expect(await sendTemplateWithResult("events-tickets", recipient, {})).toEqual({ outcome: "skipped", reason: "disabled" });
    expect(mocks.render).not.toHaveBeenCalled(); expect(mocks.record).not.toHaveBeenCalled(); expect(mocks.construct).not.toHaveBeenCalled(); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("Careers direct sender retains legacy behaviour", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    expect(await sendByTemplateKey("restart-london-invite", recipient, {})).toBe("sent");
    expect(mocks.provider).toHaveBeenCalledTimes(1);
  });
  it("awaited rendering cannot carry a stale positive permission into the provider", async () => {
    const check = vi.spyOn(dispatch, "checkMarketingDispatch").mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false, code: "marketing_suppressed" });
    expect(await sendByTemplateKey("heard-edition", recipient, {}, { entityType: "rewards_member", entityId: "synthetic-member" })).toEqual({ outcome: "refused", code: "marketing_suppressed" });
    expect(check).toHaveBeenCalledTimes(2); expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: "marketing_suppressed" }));
  });
  it("provider retry rechecks permission after its delay and stops on withdrawal", async () => {
    vi.useFakeTimers();
    const check = vi.spyOn(dispatch, "checkMarketingDispatch").mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false, code: "marketing_consent_not_granted" });
    mocks.provider.mockResolvedValueOnce({ data: null, error: { message: "synthetic retryable failure" } });
    const result = sendByTemplateKey("heard-edition", recipient, {});
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ outcome: "refused", code: "marketing_consent_not_granted" }); expect(check).toHaveBeenCalledTimes(3); expect(mocks.provider).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: "marketing_consent_not_granted" }));
  });
  it("authorization callback failure cannot become a raw SDK/error leak", async () => {
    vi.spyOn(dispatch, "checkMarketingDispatch").mockRejectedValue(new Error("private callback/recipient details"));
    expect(await sendTemplateWithResult("heard-edition", recipient, {})).toEqual({ outcome: "failed", error: "Email delivery is not permitted." });
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ status: "failed", error: "marketing_configuration_unavailable" }));
    expect(mocks.provider).not.toHaveBeenCalled();
  });
});
