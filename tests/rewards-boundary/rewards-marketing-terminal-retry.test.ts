import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaimedOutboxRow, OutboxPatch } from "@/lib/messaging/contract";

const mocks = vi.hoisted(() => ({ provider: vi.fn(), render: vi.fn(), record: vi.fn(), claim: vi.fn(), update: vi.fn() }));
vi.mock("resend", () => ({ Resend: class { emails = { send: mocks.provider }; } }));
vi.mock("@/lib/email/template-loader", () => ({ renderWithOverrides: mocks.render }));
vi.mock("@/lib/internal/cron-auth", () => ({ authorizeCronRequest: async () => true }));
// This persistence double isolates terminal consent/retry semantics. The real
// GCP selector and invalid-store refusals have their own integration suite.
vi.mock("@/lib/messaging", () => ({ resolveMessagingStore: () => "cloud-sql", messagingRepository: () => ({ claimDue: mocks.claim, updateOutbox: mocks.update, recordSend: mocks.record }) }));
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: () => ({}) }));
vi.mock("@/lib/messaging/cloud-sql", () => ({
  CloudSqlMessagingRepository: class {
    claimDue = mocks.claim;
    updateOutbox = mocks.update;
  },
}));
import * as dispatch from "@/lib/messaging/marketing-dispatch";
import { POST } from "@/app/api/internal/outbox-dispatch/route";

const row: ClaimedOutboxRow = { id: "synthetic-row", templateKey: "heard-edition", toEmail: "synthetic@example.test",
  vars: {}, entityType: "rewards_member", entityId: "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d", attempts: 0 };
let state: "queued" | "sending" | "failed";
let granted: boolean;
const request = () => new Request("https://rewards.example.test/api/internal/outbox-dispatch", { method: "POST" });
beforeEach(() => {
  vi.resetAllMocks(); state = "queued"; granted = true;
  vi.stubEnv("OUTBOX_ENABLED", "true"); vi.stubEnv("RESEND_API_KEY", "synthetic-not-a-key");
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  mocks.record.mockResolvedValue(undefined);
  mocks.render.mockResolvedValue({ subject: "Synthetic", text: "Synthetic", html: "<p>Synthetic</p>" });
  mocks.provider.mockResolvedValue({ data: { id: "synthetic-acceptance" }, error: null });
  mocks.claim.mockImplementation(async () => {
    const rows = state === "queued" ? [row] : []; if (rows.length) state = "sending";
    return { recovered: 0, rows };
  });
  mocks.update.mockImplementation(async (_id: string, patch: OutboxPatch) => { state = patch.status as typeof state; });
  vi.spyOn(dispatch, "checkMarketingDispatch").mockImplementation(async () => granted
    ? { allowed: true } : { allowed: false, code: "marketing_consent_not_granted" });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("real sender/outbox handoff with mocked authority/provider/persistence", () => {
  it("dispatcher permits, rendering withdraws, terminal write prevents revival on a renewed grant", async () => {
    mocks.render.mockImplementation(async () => { granted = false; return { subject: "Synthetic", text: "Synthetic", html: "<p>Synthetic</p>" }; });
    expect(await (await POST(request())).json()).toMatchObject({ sent: 0, failed: 1, requeued: 0 });
    expect(mocks.update).toHaveBeenCalledWith(row.id, { status: "failed", error: "marketing_consent_not_granted", nextAttemptAt: null });
    expect(mocks.provider).not.toHaveBeenCalled(); expect(state).toBe("failed");
    granted = true;
    expect(await (await POST(request())).json()).toMatchObject({ processed: 0 });
    expect(mocks.render).toHaveBeenCalledTimes(1); expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("provider failure then retry-time withdrawal is terminal and renewal cannot resurrect the row", async () => {
    vi.useFakeTimers();
    mocks.provider.mockImplementationOnce(async () => { granted = false; return { data: null, error: { message: "synthetic provider failure" } }; });
    const pending = POST(request()); await vi.runAllTimersAsync();
    expect(await (await pending).json()).toMatchObject({ sent: 0, failed: 1, requeued: 0 });
    expect(mocks.provider).toHaveBeenCalledTimes(1); expect(state).toBe("failed");
    granted = true; await POST(request()); expect(mocks.provider).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls.every(([, patch]) => patch.status !== "queued")).toBe(true);
  });
  it("provider-only failure still uses existing backoff", async () => {
    vi.useFakeTimers(); mocks.provider.mockResolvedValue({ data: null, error: { message: "synthetic provider failure" } });
    const pending = POST(request()); await vi.runAllTimersAsync();
    expect(await (await pending).json()).toMatchObject({ failed: 0, requeued: 1 });
    expect(mocks.provider).toHaveBeenCalledTimes(2);
    expect(mocks.update).toHaveBeenCalledWith(row.id, expect.objectContaining({ status: "queued", attempts: 1, nextAttemptAt: expect.any(String) }));
  });
  it("failed terminal bookkeeping is reported as unsettled after three writes, never as a provider retry", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.render.mockImplementation(async () => { granted = false; return { subject: "Synthetic", text: "Synthetic", html: "Synthetic" }; });
    mocks.update.mockRejectedValue(new Error("synthetic persistence unavailable"));
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ terminalSettlementFailures: 1, requeued: 0, failed: 1 });
    expect(mocks.update).toHaveBeenCalledTimes(3); expect(state).toBe("sending");
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("refused rows risk revival"));
    expect(mocks.provider).not.toHaveBeenCalled(); // Durable settlement remains an operator gate.
  });
  it("authority callback outage at dispatcher is terminal rather than retryable", async () => {
    vi.mocked(dispatch.checkMarketingDispatch).mockRejectedValue(new Error("private permission details"));
    expect(await (await POST(request())).json()).toMatchObject({ failed: 1, requeued: 0 });
    expect(mocks.update).toHaveBeenCalledWith(row.id, { status: "failed", error: "marketing_configuration_unavailable", nextAttemptAt: null });
    expect(mocks.provider).not.toHaveBeenCalled();
  });
});
