import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), construct: vi.fn(), send: vi.fn(), render: vi.fn(),
  repository: vi.fn(), audit: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/admin/guards", () => ({ requireAdmin: mocks.admin }));
vi.mock("@/lib/messaging", () => ({ messagingRepository: mocks.repository }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.audit }));
vi.mock("@/lib/email/template-loader", () => ({
  renderWithOverrides: mocks.render, getOverride: vi.fn(), interpolate: vi.fn(),
}));
vi.mock("resend", () => ({ Resend: class {
  constructor() { mocks.construct(); }
  emails = { send: mocks.send };
} }));

import { sendTestEmailAction } from "@/app/admin/email-templates/actions";
import { EMAIL_TEMPLATES } from "@/lib/email/templates";

const recipient = "synthetic@example.test";
const refused = { ok: false, message: "Test emails are unavailable on this product surface." };

function expectNoEffects() {
  for (const mock of Object.values(mocks)) expect(mock).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("REWARDS_MARKETING_ENABLED", "false");
  vi.stubEnv("RESEND_API_KEY", "synthetic-not-a-provider-key");
  vi.stubEnv("RESEND_FROM_EMAIL", "sender@example.test");
  mocks.admin.mockResolvedValue({ userId: "synthetic-admin", email: "admin@example.test", role: "admin" });
  mocks.render.mockResolvedValue({ subject: "Synthetic", text: "Synthetic", html: "<p>Synthetic</p>" });
  mocks.send.mockResolvedValue({ error: null });
  mocks.audit.mockResolvedValue(undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("raw SDK admin test-send boundary (mocked provider; no mail/auth/DB proof)", () => {
  it("refuses every registered template on Rewards before legacy auth/render/provider/audit", async () => {
    for (const key of Object.keys(EMAIL_TEMPLATES)) {
      expect(await sendTestEmailAction(key, recipient)).toEqual(refused);
    }
    expectNoEffects();
  });

  it.each(["true", "TRUE", "false"])("marketing flag %s cannot enable raw test sends", async (flag) => {
    vi.stubEnv("REWARDS_MARKETING_ENABLED", flag);
    expect(await sendTestEmailAction("heard-edition", recipient)).toEqual(refused);
    expectNoEffects();
  });

  it.each([
    ["rewards", "careers"], ["careers", "rewards"],
    ["rewards", undefined], [undefined, "rewards"],
    ["Rewards", "rewards"], ["rewards", "REWARDS"],
    [" rewards ", "careers"], ["careers", " rewards "],
  ])("refuses inconsistent Rewards surfaces (%s / %s)", async (server, browser) => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", server);
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", browser);
    expect(await sendTestEmailAction("magic-link", recipient)).toEqual(refused);
    expectNoEffects();
  });

  it("returns the same finite refusal for malformed input without reflecting it", async () => {
    expect(await sendTestEmailAction("private-input-marker", "private-recipient-marker")).toEqual(refused);
    expectNoEffects();
  });

  it("preserves Careers admin authorization, rendering, provider payload and audit", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    expect(await sendTestEmailAction("heard-edition", recipient)).toEqual({ ok: true, message: `Test sent to ${recipient} using sample values.` });
    expect(mocks.admin).toHaveBeenCalledTimes(1);
    expect(mocks.render).toHaveBeenCalledWith("heard-edition", expect.any(Object));
    expect(mocks.construct).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
      from: "sender@example.test", to: recipient,
      subject: "[TEST · sent by admin@example.test] Synthetic", text: "Synthetic", html: "<p>Synthetic</p>",
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "email_template_test_send", actorId: "synthetic-admin", metadata: { recipient },
    }));
  });

  it("does not weaken the Careers admin guard", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    mocks.admin.mockRejectedValue(new Error("Admin access required."));
    await expect(sendTestEmailAction("heard-edition", recipient)).rejects.toThrow("Admin access required.");
    expect(mocks.render).not.toHaveBeenCalled();
    expect(mocks.construct).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("retains Careers input refusal before provider calls", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    expect(await sendTestEmailAction("heard-edition", "invalid")).toEqual({ ok: false, message: "Please enter a valid email address." });
    expect(mocks.admin).toHaveBeenCalledTimes(1);
    expect(mocks.render).not.toHaveBeenCalled();
    expect(mocks.construct).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
