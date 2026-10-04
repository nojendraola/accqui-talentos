import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), send: vi.fn(), claim: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/internal/cron-auth", () => ({ authorizeCronRequest: mocks.authorize }));
vi.mock("@/lib/email/resend", () => ({ sendByTemplateKey: mocks.send }));
// This suite isolates consent behavior. The separate store-guard integration
// suite exercises the real selector and refuses every legacy/invalid setting.
vi.mock("@/lib/messaging", () => ({
  resolveMessagingStore: () => "cloud-sql",
  messagingRepository: () => ({ claimDue: mocks.claim, updateOutbox: mocks.update }),
}));
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: () => ({}) }));
vi.mock("@/lib/messaging/cloud-sql", () => ({
  CloudSqlMessagingRepository: class {
    claimDue = mocks.claim;
    updateOutbox = mocks.update;
  },
}));
import { POST } from "@/app/api/internal/outbox-dispatch/route";

beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("OUTBOX_ENABLED", "true");
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("REWARDS_MARKETING_ENABLED", "false");
  mocks.authorize.mockResolvedValue(true); mocks.send.mockResolvedValue("sent"); mocks.update.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());
describe("existing outbox marketing gate, mocked persistence/delivery only", () => {
  it("refused marketing is not sent/requeued; essential mail proceeds independently", async () => {
    const base = { id: "synthetic-marketing", templateKey: "heard-edition", toEmail: "synthetic@example.test", vars: {}, entityType: null, entityId: null, attempts: 0 };
    mocks.claim.mockResolvedValue({ recovered: 0, rows: [base, { ...base, id: "synthetic-essential", templateKey: "events-tickets" }] });
    const response = await POST(new Request("https://rewards.example.test/api/internal/outbox-dispatch", { method: "POST" }));
    expect(await response.json()).toMatchObject({ processed: 2, sent: 1, failed: 1, requeued: 0 });
    expect(mocks.send).toHaveBeenCalledTimes(1); expect(mocks.send.mock.calls[0]![0]).toBe("events-tickets");
    expect(mocks.update).toHaveBeenCalledWith("synthetic-marketing", { status: "failed", error: "marketing_disabled", nextAttemptAt: null });
  });
  it("master kill switch never claims, checks or sends", async () => {
    vi.stubEnv("OUTBOX_ENABLED", "false");
    const response = await POST(new Request("https://rewards.example.test/api/internal/outbox-dispatch", { method: "POST" }));
    expect(await response.json()).toEqual({ enabled: false }); expect(mocks.claim).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it("Careers outbox remains unchanged even for marketing template keys", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    mocks.claim.mockResolvedValue({ recovered: 0, rows: [{ id: "synthetic", templateKey: "restart-london-invite", toEmail: "synthetic@example.test", vars: {}, entityType: null, entityId: null, attempts: 0 }] });
    await POST(new Request("https://careers.example.test/api/internal/outbox-dispatch", { method: "POST" }));
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});
