import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClaimedOutboxRow } from "@/lib/messaging/contract";
import type { ReturnReminderSnapshot, ReturnReminderSelection } from "@/lib/messaging/rewards-return-reminders";

const review = vi.hoisted(() => ({ required: false }));
const transport = vi.hoisted(() => ({ provider: vi.fn(), override: vi.fn(), record: vi.fn(), claim: vi.fn(), update: vi.fn() }));
vi.mock("resend", () => ({ Resend: class { emails = { send: transport.provider }; } }));
vi.mock("@/lib/internal/cron-auth", () => ({ authorizeCronRequest: async () => true }));
vi.mock("@/lib/messaging", () => ({ messagingRepository: () => ({ claimDue: transport.claim, updateOutbox: transport.update,
  recordSend: transport.record, getTemplateOverride: transport.override }) }));
vi.mock("@/lib/legal/rewards-policies", () => ({ get REWARDS_POLICIES_REQUIRE_REVIEW() { return review.required; } }));
import { planReturnReminder } from "@/lib/messaging/rewards-return-reminders";
import { createMarketingDispatchCheck } from "@/lib/messaging/marketing-dispatch";
import * as dispatch from "@/lib/messaging/marketing-dispatch";
import { POST } from "@/app/api/internal/outbox-dispatch/route";
import { createReturnReminderDispatchCheck, createReturnReminderDispatchInspector, type ReturnReminderDispatchInspector } from "@/lib/messaging/rewards-return-reminders-dispatch-authority";
import { createReturnReminderScheduledRun } from "@/lib/messaging/rewards-return-reminders-scheduled";
import { createMarketingUnsubscribeUrl } from "@/lib/messaging/marketing-unsubscribe";
import { REWARDS_PROMOTIONAL_FROM, rewardsPromotionReviewDigest } from "@/lib/email/rewards-promotional-template";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import type { TokenPayload } from "google-auth-library";

const id = (n: number) => `${n}f33cb08-11f7-4c2a-af2d-ebd9aee35f6d`;
const draft = { subject: "Synthetic reminder", heading: "Saved offer", message: "Offline reviewed synthetic copy." };
function fixture() {
  const origin = "https://rewards.example.test";
  const env: Record<string, string | undefined> = {
    ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
    REWARDS_RETURN_REMINDERS_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true", REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true",
    REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true", REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED: "true", RESEND_FROM_EMAIL: REWARDS_PROMOTIONAL_FROM,
    REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: "d".repeat(64), REWARDS_CAMPAIGN_TEMPLATE_SHA256: rewardsPromotionReviewDigest(draft, origin),
    REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: origin, REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 31).toString("base64url"),
    ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql", ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true", ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform", ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
    ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-staging",
    ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
    REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE: `${origin}/api/internal/return-reminders`,
    REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT: "synthetic-scheduler@synthetic-project.iam.gserviceaccount.com",
  };
  let clock = new Date("2035-01-02T12:00:00.000Z");
  const selection: ReturnReminderSelection = { recipient: { memberId: id(0), uid: "synthetic-exact-uid" }, campaignId: id(3),
    campaignVersion: "c".repeat(64), source: { kind: "saved_offer", id: id(4), version: "a".repeat(64) }, slot: 0 };
  const snapshot: ReturnReminderSnapshot = { contractVersion: 1, asOf: clock.toISOString(), memberStatus: "active",
    recipient: { ...selection.recipient, contractVersion: 1, email: "synthetic@example.test", emailVerified: true, disabled: false },
    source: { ...selection.source, memberId: id(0), partnerId: id(1), offerId: id(2), anchorAt: "2035-01-02T11:00:00.000Z", status: "active", eligible: true },
    offer: { id: id(2), partnerId: id(1), status: "available", eligible: true },
    campaign: { id: id(3), version: selection.campaignVersion, partnerId: id(1), offerId: id(2), purpose: "promotional_email", status: "approved",
      reviewId: "synthetic-review", funding: { status: "approved", reviewId: "synthetic-funding-review" },
      windowStartsAt: "2035-01-02T10:00:00.000Z", windowEndsAt: "2035-01-03T10:00:00.000Z", draft,
      timing: { offsetsMillis: [60_000], expiresAfterMillis: 7_200_000, queueDelayMillis: 30_000,
        maxSnapshotAgeMillis: 60_000, minContactGapMillis: 600_000, memberWindowMillis: 3_600_000, maxPerMember: 2,
        contactWindowMillis: 3_600_000, maxPerContact: 2 } },
  };
  const plan = planReturnReminder(selection, snapshot, clock);
  const stored = { status: "reminder" as const, key: plan.key, fingerprint: plan.fingerprint,
    memberId: id(0), contactDigest: plan.contactDigest, expiresAt: plan.expiresAt, selection };
  const row: ClaimedOutboxRow = { id: id(7), templateKey: "rewards-promotion-v1", toEmail: snapshot.recipient.email, entityType: "rewards_member",
    entityId: id(0), attempts: 0, vars: { draft, returnReminderKey: plan.key, templateDigest: env.REWARDS_CAMPAIGN_TEMPLATE_SHA256,
      unsubscribeUrl: createMarketingUnsubscribeUrl(snapshot.recipient.email, env) } };
  const inspect = vi.fn<ReturnReminderDispatchInspector>(async () => structuredClone(stored));
  const readCurrent = vi.fn(async () => structuredClone(snapshot));
  const granted = { value: true }, suppressed = { value: false };
  const suppression = { marketingSuppressionStatus: vi.fn(async () => ({ contractVersion: 1 as const, suppressed: suppressed.value })), suppressMarketingEmail: vi.fn(async () => {}) };
  const permission = vi.fn(async () => ({ memberId: id(0), recipient: row.toEmail, purpose: "promotional_email" as const,
    documentSet: env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256!, currentApprovedGrant: granted.value }));
  const dependencies = { environment: () => env, now: () => clock, inspect, readCurrent };
  const reminder = createReturnReminderDispatchCheck(dependencies);
  const check = createMarketingDispatchCheck({ environment: () => env, reviewed: () => !review.required,
    gcpStore: () => true, permission, suppression: () => suppression, reminder });
  return { env, row, selection, snapshot, plan, stored, inspect, readCurrent, dependencies, reminder, check, permission, suppression, granted, suppressed,
    now: () => clock, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); snapshot.asOf = clock.toISOString(); } };
}
afterEach(() => { review.required = false; vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("dispatch through existing marketing check: synthetic source/consent and mocked persistence, no provider", () => {
  it("revalidates the exact current source and durable binding on every check", async () => {
    const f = fixture(); expect(await f.check(f.row)).toEqual({ allowed: true });
    expect(f.readCurrent).toHaveBeenCalledExactlyOnceWith(f.selection); expect(f.inspect).toHaveBeenCalledTimes(2);
    expect(f.permission).toHaveBeenCalledTimes(1); expect(f.suppression.marketingSuppressionStatus).toHaveBeenCalledTimes(2);
    f.snapshot.source.status = "cancelled";
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_mismatch" });
  });
  it.each([
    ["source removed", (s: ReturnReminderSnapshot) => { s.source.eligible = false; }],
    ["source closed", (s: ReturnReminderSnapshot) => { s.source.status = "closed"; }],
    ["source replaced", (s: ReturnReminderSnapshot) => { s.source.version = "b".repeat(64); }],
    ["wrong member", (s: ReturnReminderSnapshot) => { s.source.memberId = id(1); }],
    ["offer closed", (s: ReturnReminderSnapshot) => { s.offer.status = "closed"; }],
    ["offer ineligible", (s: ReturnReminderSnapshot) => { s.offer.eligible = false; }],
    ["offer changed", (s: ReturnReminderSnapshot) => { s.offer.id = id(5); }],
    ["campaign cancelled", (s: ReturnReminderSnapshot) => { s.campaign.status = "cancelled"; }],
    ["campaign changed", (s: ReturnReminderSnapshot) => { s.campaign.version = "b".repeat(64); }],
    ["deadline extended", (s: ReturnReminderSnapshot) => { s.campaign.windowEndsAt = "2035-01-04T10:00:00.000Z"; }],
    ["review changed", (s: ReturnReminderSnapshot) => { s.campaign.reviewId = "another-review"; }],
    ["funding revoked", (s: ReturnReminderSnapshot) => { s.campaign.funding.status = "revoked"; }],
    ["funding changed", (s: ReturnReminderSnapshot) => { s.campaign.funding.reviewId = "another-funding"; }],
    ["account closed", (s: ReturnReminderSnapshot) => { s.memberStatus = "closed"; }],
    ["account suspended", (s: ReturnReminderSnapshot) => { s.memberStatus = "suspended"; }],
    ["contact changed", (s: ReturnReminderSnapshot) => { s.recipient.email = "other@example.test"; }],
    ["contact disabled", (s: ReturnReminderSnapshot) => { s.recipient.disabled = true as never; }],
    ["contact unverified", (s: ReturnReminderSnapshot) => { s.recipient.emailVerified = false as never; }],
    ["UID changed", (s: ReturnReminderSnapshot) => { s.recipient.uid = "other-uid"; }],
    ["copy changed", (s: ReturnReminderSnapshot) => { s.campaign.draft = { ...draft, subject: "Other" }; }],
  ] as const)("denies %s after queueing", async (_label, change) => {
    const f = fixture(); change(f.snapshot);
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_mismatch" });
  });
  it("does not impose a fresh undo delay at dispatch, but expires at the exact half-open deadline", async () => {
    const f = fixture(); f.advance(Date.parse(f.plan.expiresAt) - f.now().getTime() - 1);
    expect(await f.check(f.row)).toEqual({ allowed: true });
    f.advance(1); expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_mismatch" });
  });
  it("expires/fails freshness after final suppression waits instead of reusing a positive plan", async () => {
    const f = fixture(); f.suppression.marketingSuppressionStatus.mockImplementationOnce(async () => ({ contractVersion: 1, suppressed: false }))
      .mockImplementationOnce(async () => { f.advance(60_001); return { contractVersion: 1, suppressed: false }; });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_mismatch" });
  });
  it("rechecks durable cancellation after the source await and never caches previous permission", async () => {
    const f = fixture(); f.readCurrent.mockImplementation(async () => { f.inspect.mockResolvedValue({ status: "refused" }); return f.snapshot; });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_reconciliation_required" });
    f.granted.value = false;
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_not_granted" });
    f.granted.value = true; f.suppressed.value = true;
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_suppressed" });
  });
  it("requires current source implementation and strict durable responses; no error details escape", async () => {
    const f = fixture();
    expect(await createReturnReminderDispatchCheck({ ...f.dependencies, readCurrent: undefined })(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_unavailable" });
    f.readCurrent.mockRejectedValue(new Error("private credentials / address"));
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_unavailable" });
    f.inspect.mockResolvedValue({ status: "reminder", accepted: true });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_unavailable" });
  });
  it.each([undefined, "false", "TRUE", "1"])("independent exact reminder gate %s denies already queued rows", async value => {
    const f = fixture(); f.env.REWARDS_RETURN_REMINDERS_ENABLED = value;
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_disabled" }); expect(f.readCurrent).not.toHaveBeenCalled();
  });
  it("actual review remains required; no test setting becomes an accepted production grant", async () => {
    const f = fixture(); review.required = true;
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_disabled" }); expect(f.inspect).not.toHaveBeenCalled();
  });
  it("accepts JSONB key ordering and refuses forged content, attribution and expiry bindings", async () => {
    const f = fixture(); (f.row.vars as Record<string, unknown>).draft = { heading: draft.heading, message: draft.message, subject: draft.subject };
    expect(await f.check(f.row)).toEqual({ allowed: true });
    f.stored.expiresAt = "2035-01-03T12:00:00.000Z";
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "reminder_dispatch_mismatch" });
  });
  it("essential mail and legacy surfaces never acquire a reminder dependency", async () => {
    const f = fixture(); expect(await f.check({ ...f.row, templateKey: "verify-email", vars: {} })).toEqual({ allowed: true });
    f.env.ACCQUI_PRODUCT_SURFACE = "careers"; f.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE = "careers";
    expect(await f.check(f.row)).toEqual({ allowed: true }); expect(f.inspect).not.toHaveBeenCalled();
  });
  it("parameterizes the real exact executor lookup; default missing migration refuses", async () => {
    const f = fixture(); const query = vi.fn().mockResolvedValue({ rows: [{ result: f.stored }] });
    const read = createReturnReminderDispatchInspector({ environment: () => f.env, db: { query } as PlatformSqlExecutor });
    expect(await read(f.row)).toEqual(f.stored);
    expect(query.mock.calls[0][1]).toEqual([f.row.id, f.row.entityId, f.row.toEmail, JSON.stringify(f.row.vars)]);
    query.mockRejectedValue(new Error("missing function / secret SQL"));
    await expect(read(f.row)).rejects.toThrow(/^Return reminder dispatch authority unavailable\.$/);
    f.env.ACCQUI_REWARDS_MESSAGING_STORE = "supabase"; query.mockClear();
    await expect(read(f.row)).rejects.toThrow(); expect(query).not.toHaveBeenCalled();
  });
});

describe("existing real route → sender → reminder check; provider/authority/storage mocked", () => {
  function runtime() {
    const f = fixture(); let status = "queued";
    for (const [key, value] of Object.entries(f.env)) vi.stubEnv(key, value);
    vi.stubEnv("OUTBOX_ENABLED", "true"); vi.stubEnv("RESEND_API_KEY", "synthetic-not-a-key");
    transport.override.mockResolvedValue(null); transport.record.mockResolvedValue(undefined);
    transport.provider.mockResolvedValue({ data: { id: "synthetic-acceptance" }, error: null });
    transport.claim.mockImplementation(async () => { const rows = status === "queued" ? [f.row] : []; if (rows.length) status = "sending"; return { recovered: 0, rows }; });
    transport.update.mockImplementation(async (_id, patch) => { status = patch.status; });
    vi.spyOn(dispatch, "checkMarketingDispatch").mockImplementation(f.check);
    return { ...f, status: () => status, run: () => POST(new Request("https://rewards.example.test/api/internal/outbox-dispatch", { method: "POST" })) };
  }
  it("blocks a row cancelled before dispatch with zero provider calls and terminal settlement", async () => {
    transport.provider.mockClear(); const f = runtime(); f.snapshot.source.status = "cancelled";
    expect(await (await f.run()).json()).toMatchObject({ sent: 0, failed: 1, requeued: 0 });
    expect(transport.provider).not.toHaveBeenCalled(); expect(f.status()).toBe("failed");
    f.snapshot.source.status = "active"; expect(await (await f.run()).json()).toMatchObject({ processed: 0 }); expect(transport.provider).not.toHaveBeenCalled();
  });
  it("source cancellation during actual promotional rendering refuses the inner send", async () => {
    transport.provider.mockClear(); const f = runtime(); transport.override.mockImplementation(async () => { f.snapshot.source.status = "cancelled"; return null; });
    expect(await (await f.run()).json()).toMatchObject({ sent: 0, failed: 1, requeued: 0 });
    expect(transport.provider).not.toHaveBeenCalled(); expect(f.status()).toBe("failed");
  });
  it("provider uncertainty is quarantined without an automatic second send", async () => {
    transport.provider.mockClear(); vi.useFakeTimers(); const f = runtime();
    transport.provider.mockImplementationOnce(async () => { f.snapshot.source.status = "cancelled"; return { data: null, error: { message: "synthetic failure" } }; });
    const pending = f.run(); await vi.runAllTimersAsync();
    expect(await (await pending).json()).toMatchObject({ sent: 0, failed: 1, requeued: 0 });
    expect(transport.provider).toHaveBeenCalledTimes(1); expect(f.status()).toBe("failed");
    expect(transport.update).toHaveBeenLastCalledWith(f.row.id, {
      status: "failed", error: "reminder_reconciliation_required", nextAttemptAt: null,
    });
  });
  it.each(["provider_error", "provider_throw", "missing_provider_receipt"] as const)("quarantines %s without a provider retry or error-detail leak", async failure => {
    transport.provider.mockClear(); const f = runtime();
    if (failure === "provider_throw") transport.provider.mockRejectedValueOnce(new Error("private provider details"));
    else transport.provider.mockResolvedValueOnce(failure === "provider_error"
      ? { data: null, error: { message: "private provider details" } }
      : { data: null, error: null });
    expect(await (await f.run()).json()).toMatchObject({ sent: 0, failed: 1, requeued: 0 });
    expect(transport.provider).toHaveBeenCalledTimes(1);
    expect(f.status()).toBe("failed");
    expect(transport.update).toHaveBeenLastCalledWith(f.row.id, {
      status: "failed", error: "reminder_reconciliation_required", nextAttemptAt: null,
    });
    expect(transport.record).toHaveBeenLastCalledWith(expect.objectContaining({
      status: "failed", error: "reminder_reconciliation_required",
    }));
  });
  it("forwards the actual durable outbox ID through every inner sender recheck", async () => {
    transport.provider.mockClear(); const f = runtime();
    expect(await (await f.run()).json()).toMatchObject({ sent: 1, failed: 0, requeued: 0 });
    expect(f.inspect.mock.calls.length).toBeGreaterThanOrEqual(6);
    expect(f.inspect.mock.calls.every(([row]) => row.id === f.row.id)).toBe(true);
    expect(transport.provider).toHaveBeenCalledTimes(1);
  });
  it("preserves non-reminder campaign dispatch and its existing bounded provider retry", async () => {
    transport.provider.mockClear(); vi.useFakeTimers(); const f = runtime();
    delete (f.row.vars as Record<string, unknown>).returnReminderKey;
    f.inspect.mockResolvedValue({ status: "not_reminder" });
    transport.provider.mockResolvedValueOnce({ data: null, error: { message: "synthetic campaign failure" } });
    const pending = f.run(); await vi.runAllTimersAsync();
    expect(await (await pending).json()).toMatchObject({ sent: 1, failed: 0, requeued: 0 });
    expect(transport.provider).toHaveBeenCalledTimes(2);
    expect(f.readCurrent).not.toHaveBeenCalled();
    expect(f.inspect.mock.calls.every(([row]) => row.id === f.row.id)).toBe(true);
  });
});

describe("strict scheduler and server-owned audience, with synthetic signed-payload verification only", () => {
  function scheduled() {
    const f = fixture();
    const payload: TokenPayload = { iss: "https://accounts.google.com", sub: "synthetic-subject", aud: f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE!,
      email: f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT!, email_verified: true, exp: f.now().getTime() / 1000 + 60, iat: f.now().getTime() / 1000 };
    const verifyToken = vi.fn(async () => payload);
    const selectDue = vi.fn(async () => [] as ReturnReminderSelection[]);
    const deps = { environment: () => f.env, now: f.now, verifyToken, selectDue, batchLimit: 5 };
    const request = (changes: RequestInit = {}, url = payload.aud) => new Request(url!, { method: "POST", headers: { authorization: "Bearer synthetic.payload.signature" }, ...changes });
    return { ...f, payload, verifyToken, selectDue, deps, request, run: createReturnReminderScheduledRun(deps) };
  }
  it("selects only from the server callback after exact caller verification", async () => {
    const f = scheduled(); expect(await f.run(f.request())).toEqual({ status: "processed", results: [] });
    expect(f.selectDue).toHaveBeenCalledExactlyOnceWith();
    expect(f.verifyToken).toHaveBeenCalledExactlyOnceWith("synthetic.payload.signature", f.payload.aud);
  });
  it.each(["aud", "email", "iss", "sub"] as const)("denies mismatched/missing %s before source reads", async key => {
    const f = scheduled(); f.payload[key] = "wrong";
    // Subject is a verified Google identity and must be present, not an arbitrary allowlist DTO.
    if (key === "sub") f.payload.sub = "";
    expect((await f.run(f.request({}, f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE))).status).toBe("refused"); expect(f.selectDue).not.toHaveBeenCalled();
  });
  it("denies expired/unverified tokens, legacy secrets, caller selections and non-exact routes", async () => {
    const f = scheduled(); f.env.CRON_SECRET = "synthetic.payload.signature";
    for (const request of [f.request({ body: JSON.stringify({ recipient: f.selection }) }), f.request({ method: "GET" }), f.request({}, `${f.payload.aud}?member=${id(0)}`)]) {
      expect((await f.run(request)).status).toBe("refused");
    }
    f.payload.email_verified = false; expect((await f.run(f.request())).status).toBe("refused");
    f.payload.email_verified = true; f.payload.exp = f.now().getTime() / 1000; expect((await f.run(f.request())).status).toBe("refused");
    expect(f.selectDue).not.toHaveBeenCalled();
  });
  it("requires explicit batch bound and refuses expiry/configuration changes during audience selection", async () => {
    const f = scheduled(); expect((await createReturnReminderScheduledRun({ ...f.deps, batchLimit: undefined })(f.request())).status).toBe("refused");
    f.selectDue.mockImplementation(async () => { f.advance(60_000); return [f.selection]; });
    expect((await f.run(f.request())).status).toBe("refused");
  });
});
