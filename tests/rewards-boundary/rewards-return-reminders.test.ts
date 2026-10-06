import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { EnqueueBatchArgs } from "@/lib/email/outbox";
import type { ReturnReminderClaim, ReturnReminderRepository, ReturnReminderSelection, ReturnReminderSnapshot } from "@/lib/messaging/rewards-return-reminders";

// Offline review substitute only. Real source review remains required/default off.
const review = vi.hoisted(() => ({ required: false }));
vi.mock("@/lib/legal/rewards-policies", () => ({ get REWARDS_POLICIES_REQUIRE_REVIEW() { return review.required; } }));
import { createRewardsReturnReminders, planReturnReminder } from "@/lib/messaging/rewards-return-reminders";
import { CloudSqlReturnReminderRepository } from "@/lib/messaging/rewards-return-reminders-cloud-sql";
import { createMarketingDispatchCheck } from "@/lib/messaging/marketing-dispatch";
import { REWARDS_PROMOTIONAL_FROM, rewardsPromotionReviewDigest } from "@/lib/email/rewards-promotional-template";
import { readMarketingUnsubscribeToken } from "@/lib/messaging/marketing-unsubscribe";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import type { MarketingPermissionReader } from "@/lib/messaging/marketing-contract";

const memberId = "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const partnerId = "1f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const offerId = "2f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const campaignId = "3f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const sourceId = "4f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const token = "5f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const batchId = "6f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const origin = "https://rewards.example.test";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const draft = { subject: "Synthetic reminder", heading: "Saved offer", message: "Offline reviewed synthetic copy." };

function fixture() {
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
  };
  const selection: ReturnReminderSelection = { recipient: { memberId, uid: "synthetic-exact-uid" }, campaignId,
    campaignVersion: "c".repeat(64), source: { kind: "saved_offer", id: sourceId, version: "a".repeat(64) }, slot: 0 };
  let clock = new Date("2035-01-02T12:00:00.000Z");
  const snapshot: ReturnReminderSnapshot = { contractVersion: 1, asOf: clock.toISOString(), memberStatus: "active",
    recipient: { ...selection.recipient, contractVersion: 1, email: "synthetic@example.test", emailVerified: true, disabled: false },
    source: { ...selection.source, memberId, partnerId, offerId, anchorAt: "2035-01-02T11:00:00.000Z", status: "active", eligible: true },
    offer: { id: offerId, partnerId, status: "available", eligible: true },
    campaign: { id: campaignId, version: selection.campaignVersion, partnerId, offerId, purpose: "promotional_email", status: "approved",
      reviewId: "synthetic-review", funding: { status: "approved", reviewId: "synthetic-funding-review" },
      windowStartsAt: "2035-01-02T10:00:00.000Z", windowEndsAt: "2035-01-03T10:00:00.000Z", draft,
      timing: { offsetsMillis: [60_000, 120_000], expiresAfterMillis: 7_200_000, queueDelayMillis: 30_000,
        maxSnapshotAgeMillis: 60_000, minContactGapMillis: 600_000, memberWindowMillis: 3_600_000, maxPerMember: 2,
        contactWindowMillis: 3_600_000, maxPerContact: 2 } },
  };
  const permissionState = { granted: true, suppressed: false };
  const permission = vi.fn(async (input: Parameters<MarketingPermissionReader>[0]) => ({
    memberId: input.entityId!, recipient: input.recipient, purpose: "promotional_email" as const,
    documentSet: input.documentSet, currentApprovedGrant: permissionState.granted,
  }));
  const checkDispatch = createMarketingDispatchCheck({ environment: () => env, reviewed: () => true, gcpStore: () => true, permission,
    suppression: () => ({ marketingSuppressionStatus: async () => ({ contractVersion: 1, suppressed: permissionState.suppressed }), suppressMarketingEmail: async () => {} }) });
  // SYNTHETIC reservation model only: no database concurrency, grants or RLS
  // proof. Shared across factory instances to exercise restart/replay behavior.
  const rows = new Map<string, ReturnReminderClaim & { status: "claimed" | "queued" | "refused"; reserved: number }>();
  const queued: EnqueueBatchArgs[] = [];
  const repository: ReturnReminderRepository = {
    claim: vi.fn<ReturnReminderRepository["claim"]>(async input => {
      const old = rows.get(input.key);
      if (old) {
        if (old.fingerprint !== input.fingerprint) return { status: "refused", code: "reminder_claim_conflict" };
        if (old.status === "queued") return { status: "queued", batchId, count: 1 };
        return old.status === "refused" ? { status: "refused", code: "reminder_revoked" } : { status: "busy" };
      }
      const active = [...rows.values()].filter(row => row.status !== "refused");
      const t = clock.getTime(), limits = input.limits;
      if (!limits.maxPerMember || !limits.maxPerContact
        || active.some(row => row.contactDigest === input.contactDigest && (row.status === "claimed" || t - row.reserved < limits.minContactGapMillis))
        || active.filter(row => row.memberId === input.memberId && (row.status === "claimed" || t - row.reserved < limits.memberWindowMillis)).length >= limits.maxPerMember
        || active.filter(row => row.contactDigest === input.contactDigest && (row.status === "claimed" || t - row.reserved < limits.contactWindowMillis)).length >= limits.maxPerContact) {
        return { status: "refused", code: "reminder_cap_reached" };
      }
      rows.set(input.key, { ...input, status: "claimed", reserved: t });
      return { status: "claimed", token };
    }),
    enqueue: vi.fn<ReturnReminderRepository["enqueue"]>(async input => {
      const row = rows.get(input.key)!;
      expect(row.status).toBe("claimed"); expect(input.token).toBe(token);
      if (permissionState.suppressed) { row.status = "refused"; return { status: "refused", code: "reminder_suppressed" }; }
      row.status = "queued"; row.reserved = clock.getTime(); queued.push(input.args);
      return { status: "queued", batchId, count: 1 };
    }),
    refuse: vi.fn<ReturnReminderRepository["refuse"]>(async input => { rows.get(input.key)!.status = "refused"; }),
  };
  const dependencies = { environment: () => env, now: () => clock, repository, checkDispatch,
    authorize: vi.fn(async () => ({ surface: "rewards" as const, capability: "promotional_email" as const, kind: "job" as const, subject: "synthetic-job" })),
    readCurrent: vi.fn(async () => structuredClone(snapshot)), readOverride: vi.fn(async () => null) };
  return { env, selection, snapshot, repository, rows, queued, permissionState, permission, dependencies,
    worker: createRewardsReturnReminders(dependencies), clock: () => clock, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); snapshot.asOf = clock.toISOString(); } };
}

describe("explicit deterministic return reminder plans", () => {
  it("derives each bounded slot from an exact saved offer or approved business-return source", () => {
    const f = fixture(); const first = planReturnReminder(f.selection, f.snapshot, f.clock());
    expect(first.dueAt).toBe("2035-01-02T11:01:00.000Z"); expect(first.expiresAt).toBe("2035-01-02T13:01:00.000Z");
    expect(first.scheduledFor).toBe("2035-01-02T12:00:30.000Z");
    expect(planReturnReminder(f.selection, structuredClone(f.snapshot), f.clock()).key).toBe(first.key);
    expect(planReturnReminder({ ...f.selection, slot: 1 }, f.snapshot, f.clock()).key).not.toBe(first.key);
    f.selection.source.kind = "business_return"; f.snapshot.source.kind = "business_return";
    expect(planReturnReminder(f.selection, f.snapshot, f.clock()).key).not.toBe(first.key);
  });
  it("keeps occurrence identity fixed on contact change and detects changed bindings", () => {
    const f = fixture(); const before = planReturnReminder(f.selection, f.snapshot, f.clock());
    f.snapshot.recipient.email = "changed@example.test";
    const after = planReturnReminder(f.selection, f.snapshot, f.clock());
    expect(after.key).toBe(before.key); expect(after.fingerprint).not.toBe(before.fingerprint);
    expect(JSON.stringify(after.limits)).not.toContain("offsetsMillis");
  });
  it("honours the half-open approved window and refuses late undo delays", () => {
    const f = fixture(); f.snapshot.campaign.windowStartsAt = f.clock().toISOString();
    expect(planReturnReminder(f.selection, f.snapshot, f.clock()).dueAt).toBe(f.clock().toISOString());
    f.snapshot.campaign.windowEndsAt = "2035-01-02T12:00:30.000Z";
    expect(() => planReturnReminder(f.selection, f.snapshot, f.clock())).toThrow();
    f.snapshot.campaign.windowEndsAt = f.clock().toISOString();
    expect(() => planReturnReminder(f.selection, f.snapshot, f.clock())).toThrow();
  });
});

describe("existing producer + current consent + synthetic durable claims; no provider", () => {
  it("queues one reviewed existing-template member row with signed unsubscribe, explicit timing, and no grant/UID in vars", async () => {
    const f = fixture(); expect(await f.worker.runDue(f.selection)).toEqual({ status: "queued", batchId, count: 1 });
    const args = f.queued[0]!; expect(args.templateKey).toBe("rewards-promotion-v1"); expect(args.createdBy).toBeNull();
    expect(args.recipients).toHaveLength(1); expect(args.recipients[0]).toMatchObject({ to: f.snapshot.recipient.email, entityType: "rewards_member", entityId: memberId });
    const vars = args.recipients[0]!.vars;
    expect(readMarketingUnsubscribeToken(new URL(vars.unsubscribeUrl as string).searchParams.get("token")!, f.env)).toBe(f.snapshot.recipient.email);
    expect(vars.draft).toEqual(draft); expect(JSON.stringify(args)).not.toMatch(/synthetic-exact-uid|currentApprovedGrant|authorization|cookie/);
    expect(f.permission).toHaveBeenCalledTimes(3); expect(f.dependencies.readCurrent.mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(vi.mocked(f.repository.enqueue).mock.calls[0]![0].scheduledFor).toBe("2035-01-02T12:00:30.000Z");
  });
  it.each([undefined, "false", "TRUE", "1", " true "])("refuses flag %s without source reads or claims", async value => {
    const f = fixture(); f.env.REWARDS_RETURN_REMINDERS_ENABLED = value;
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_disabled" });
    expect(f.dependencies.readCurrent).not.toHaveBeenCalled(); expect(f.repository.claim).not.toHaveBeenCalled();
  });
  it.each(["REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED", "REWARDS_CAMPAIGN_PRODUCER_ENABLED", "REWARDS_MARKETING_ENABLED", "REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED"])("requires existing independent gate %s", async key => {
    const f = fixture(); delete f.env[key]; expect((await f.worker.runDue(f.selection)).status).toBe("refused"); expect(f.repository.claim).not.toHaveBeenCalled();
  });
  it("defaults deny and missing authority/source/repository never falls through to a real enqueue", async () => {
    expect(await createRewardsReturnReminders({ environment: () => ({}) }).runDue({})).toEqual({ status: "refused", code: "reminder_disabled" });
    const f = fixture();
    for (const changed of [{ authorize: undefined }, { readCurrent: undefined }, { repository: undefined }]) {
      expect((await createRewardsReturnReminders({ ...f.dependencies, ...changed }).runDue(f.selection)).status).toBe("refused");
    }
    expect(f.repository.claim).not.toHaveBeenCalled(); expect(f.repository.enqueue).not.toHaveBeenCalled();
  });
  it("denies an operator and an invalid product surface before exact-source reads", async () => {
    const f = fixture(); f.dependencies.authorize.mockResolvedValue({ surface: "rewards", capability: "promotional_email", kind: "operator", subject: "browser" } as never);
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "campaign_authority_unavailable" });
    expect(f.dependencies.readCurrent).not.toHaveBeenCalled();
    f.env.ACCQUI_PRODUCT_SURFACE = "careers"; f.env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE = "careers";
    expect((await f.worker.runDue(f.selection)).status).toBe("refused");
  });
  it.each(["email", "currentApprovedGrant", "trustedRecipient", "schedule", "funding"])("rejects browser-injected %s", async field => {
    const f = fixture(); expect(await f.worker.runDue({ ...f.selection, [field]: "untrusted" })).toEqual({ status: "refused", code: "reminder_input_invalid" });
    expect(f.dependencies.readCurrent).not.toHaveBeenCalled();
  });
  it.each([
    ["closed member", (s: ReturnReminderSnapshot) => { s.memberStatus = "closed"; }],
    ["cancelled source", (s: ReturnReminderSnapshot) => { s.source.status = "cancelled"; }],
    ["unsaved/ineligible", (s: ReturnReminderSnapshot) => { s.source.eligible = false; }],
    ["unavailable offer", (s: ReturnReminderSnapshot) => { s.offer.status = "unavailable"; }],
    ["ineligible offer", (s: ReturnReminderSnapshot) => { s.offer.eligible = false; }],
    ["closed campaign", (s: ReturnReminderSnapshot) => { s.campaign.status = "closed"; }],
    ["funding revoked", (s: ReturnReminderSnapshot) => { s.campaign.funding.status = "revoked"; }],
    ["wrong member", (s: ReturnReminderSnapshot) => { s.source.memberId = partnerId; }],
    ["wrong UID", (s: ReturnReminderSnapshot) => { s.recipient.uid = "wrong"; }],
    ["wrong offer/business", (s: ReturnReminderSnapshot) => { s.offer.partnerId = offerId; }],
    ["stale timestamp", (s: ReturnReminderSnapshot) => { s.asOf = "2035-01-02T10:00:00.000Z"; }],
    ["future timestamp", (s: ReturnReminderSnapshot) => { s.asOf = "2035-01-02T13:00:00.000Z"; }],
    ["stale campaign version", (s: ReturnReminderSnapshot) => { s.campaign.version = "f".repeat(64); }],
    ["missing funding", (s: ReturnReminderSnapshot) => { delete (s.campaign as Partial<typeof s.campaign>).funding; }],
    ["missing cap", (s: ReturnReminderSnapshot) => { delete (s.campaign.timing as Partial<typeof s.campaign.timing>).maxPerContact; }],
    ["missing timing", (s: ReturnReminderSnapshot) => { delete (s.campaign as Partial<typeof s.campaign>).timing; }],
    ["invalid offsets", (s: ReturnReminderSnapshot) => { s.campaign.timing.offsetsMillis = [60_000, 60_000]; }],
  ] as const)("refuses %s before claims", async (_label, mutate) => {
    const f = fixture(); mutate(f.snapshot); expect((await f.worker.runDue(f.selection)).status).toBe("refused");
    expect(f.repository.claim).not.toHaveBeenCalled(); expect(f.queued).toHaveLength(0);
  });
  it("refuses not-due and expired slots, never selecting an alternate schedule", async () => {
    const f = fixture(); f.snapshot.campaign.timing.offsetsMillis = [7_200_000];
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_not_due" });
    f.snapshot.campaign.timing.offsetsMillis = [0]; f.snapshot.campaign.timing.expiresAfterMillis = 60_000;
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_expired" });
  });
  it("refuses unreviewed template, unavailable consent, and current withdrawal/suppression", async () => {
    const f = fixture(); delete f.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256;
    expect((await f.worker.runDue(f.selection)).status).toBe("refused"); expect(f.repository.claim).not.toHaveBeenCalled();
    f.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256 = rewardsPromotionReviewDigest(draft, origin);
    f.permission.mockRejectedValueOnce(new Error("private transport body"));
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "marketing_consent_unavailable" });
    f.permissionState.granted = false;
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "marketing_consent_not_granted" });
    f.permissionState.granted = true; f.permissionState.suppressed = true;
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "marketing_suppressed" }); expect(f.queued).toHaveLength(0);
  });
  it.each(["consent", "suppression", "closure", "contact", "offer", "window", "review", "gate"])("rechecks %s after claim with the synthetic reservation model", async change => {
    const f = fixture(); const originalClaim = f.repository.claim;
    f.repository.claim = vi.fn(async input => {
      const result = await originalClaim(input);
      if (change === "consent") f.permissionState.granted = false;
      if (change === "suppression") f.permissionState.suppressed = true;
      if (change === "closure") f.snapshot.memberStatus = "closed";
      if (change === "contact") f.snapshot.recipient.email = "changed@example.test";
      if (change === "offer") f.snapshot.offer.status = "closed";
      if (change === "window") f.snapshot.campaign.windowEndsAt = f.clock().toISOString();
      if (change === "review") f.snapshot.campaign.reviewId = "changed-review";
      if (change === "gate") f.env.REWARDS_RETURN_REMINDERS_ENABLED = "false";
      return result;
    });
    expect((await createRewardsReturnReminders(f.dependencies).runDue(f.selection)).status).toBe("refused");
    expect(f.repository.enqueue).not.toHaveBeenCalled(); expect(f.repository.refuse).toHaveBeenCalledTimes(1);
    expect([...f.rows.values()][0]!.status).toBe("refused");
  });
  it("checks consent again after the final source read and does not resurrect refused work after a renewed grant", async () => {
    const f = fixture(); f.dependencies.readCurrent.mockImplementation(async () => {
      if (f.dependencies.readCurrent.mock.calls.length === 5) f.permissionState.granted = false;
      return structuredClone(f.snapshot);
    });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "marketing_consent_not_granted" });
    expect(f.repository.enqueue).not.toHaveBeenCalled(); f.permissionState.granted = true;
    expect(await createRewardsReturnReminders(f.dependencies).runDue(f.selection)).toEqual({ status: "refused", code: "reminder_revoked" });
  });
  it("stops when time passes the expiry during a final permission read", async () => {
    const f = fixture(); const read = f.permission.getMockImplementation()!;
    f.snapshot.campaign.timing.maxSnapshotAgeMillis = 7_200_000;
    f.permission.mockImplementation(async input => { if (f.permission.mock.calls.length === 3) f.advance(4_000_000); return read(input); });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_expired" });
    expect(f.repository.enqueue).not.toHaveBeenCalled();
  });
  it("replays after restart without a second outbox call and rejects a rebound contact", async () => {
    const f = fixture(); expect((await f.worker.runDue(f.selection)).status).toBe("queued");
    expect(await createRewardsReturnReminders(f.dependencies).runDue(f.selection)).toEqual({ status: "already_queued", batchId, count: 1 });
    expect(f.repository.enqueue).toHaveBeenCalledTimes(1); f.snapshot.recipient.email = "changed@example.test";
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_claim_conflict" }); expect(f.queued).toHaveLength(1);
  });
  it("two synthetic concurrent invokers cannot enqueue the same due key twice", async () => {
    const f = fixture(); const results = await Promise.all([f.worker.runDue(f.selection), createRewardsReturnReminders(f.dependencies).runDue(f.selection)]);
    expect(results.map(result => result.status).sort()).toEqual(["busy", "queued"]); expect(f.queued).toHaveLength(1);
  });
  it.each(["contact gap", "member cap", "contact cap", "zero cap"])("reserves %s across different due slots", async kind => {
    const f = fixture();
    if (kind !== "contact gap") f.snapshot.campaign.timing.minContactGapMillis = 0;
    if (kind === "member cap") f.snapshot.campaign.timing.maxPerMember = 1;
    if (kind === "contact cap") f.snapshot.campaign.timing.maxPerContact = 1;
    if (kind === "zero cap") f.snapshot.campaign.timing.maxPerContact = 0;
    const first = await f.worker.runDue(f.selection);
    expect(first.status).toBe(kind === "zero cap" ? "refused" : "queued");
    expect(await f.worker.runDue({ ...f.selection, slot: 1 })).toEqual({ status: "refused", code: "reminder_cap_reached" });
    expect(f.queued).toHaveLength(kind === "zero cap" ? 0 : 1);
  });
  it("uses current global contact reservations across members and campaigns", async () => {
    const f = fixture(); expect((await f.worker.runDue(f.selection)).status).toBe("queued");
    f.selection.recipient.memberId = sourceId; f.snapshot.recipient.memberId = sourceId; f.snapshot.source.memberId = sourceId;
    f.selection.campaignId = offerId; f.snapshot.campaign.id = offerId;
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_cap_reached" });
  });
  it("allows another explicitly approved slot only after the configured frequency boundary", async () => {
    const f = fixture(); expect((await f.worker.runDue(f.selection)).status).toBe("queued"); f.advance(600_000);
    expect((await f.worker.runDue({ ...f.selection, slot: 1 })).status).toBe("queued"); expect(f.queued).toHaveLength(2);
  });
  it("a commit followed by lost response is reconciled by replay, never blind enqueue/resend", async () => {
    const f = fixture(); const original = f.repository.enqueue;
    f.repository.enqueue = vi.fn(async input => { await original(input); throw new Error("lost response with secret detail"); });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "reconciliation_required" });
    expect(await createRewardsReturnReminders(f.dependencies).runDue(f.selection)).toEqual({ status: "already_queued", batchId, count: 1 });
    expect(f.repository.enqueue).toHaveBeenCalledTimes(1); expect(f.repository.refuse).not.toHaveBeenCalled();
  });
  it("an unknown outcome with no proven commit leaves its claim blocked at every age", async () => {
    const f = fixture(); f.repository.enqueue = vi.fn(async () => { throw new Error("unknown outcome"); });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "reconciliation_required" });
    f.advance(30_000); expect(await f.worker.runDue(f.selection)).toEqual({ status: "busy" }); expect(f.repository.enqueue).toHaveBeenCalledTimes(1);
    expect(f.repository.refuse).not.toHaveBeenCalled();
  });
  it("lost claim acknowledgement cannot authorize an enqueue or automatic claim takeover", async () => {
    const f = fixture(); const original = f.repository.claim;
    f.repository.claim = vi.fn(async input => { await original(input); throw new Error("lost claim acknowledgement"); });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "reconciliation_required" });
    expect(f.repository.enqueue).not.toHaveBeenCalled();
    f.repository.claim = original;
    expect(await createRewardsReturnReminders(f.dependencies).runDue(f.selection)).toEqual({ status: "busy" });
  });
  it("definite suppression at the atomic persistence boundary remains a terminal refusal", async () => {
    const f = fixture(); const original = f.repository.enqueue;
    f.repository.enqueue = vi.fn(async input => { f.permissionState.suppressed = true; return original(input); });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_suppressed" });
    expect(f.repository.refuse).not.toHaveBeenCalled(); expect(f.queued).toHaveLength(0);
    f.permissionState.suppressed = false;
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_revoked" });
  });
  it("lost terminal-refusal bookkeeping leaves the reservation blocked for reconciliation", async () => {
    const f = fixture(); const original = f.repository.claim;
    f.repository.claim = vi.fn(async input => { const result = await original(input); f.permissionState.granted = false; return result; });
    f.repository.refuse = vi.fn(async () => { throw new Error("private persistence details"); });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "reconciliation_required" }); expect(f.repository.enqueue).not.toHaveBeenCalled();
    f.permissionState.granted = true; f.repository.claim = original;
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "busy" });
  });
  it("durable cancellation/provider uncertainty and unknown claim/refusal writes never manufacture queue success", async () => {
    const f = fixture();
    for (const result of [{ status: "refused", code: "reminder_cancelled" }, { status: "reconciliation_required" }] as const) {
      f.repository.claim = vi.fn(async () => result); expect(await f.worker.runDue(f.selection)).toEqual(result);
    }
    f.repository.claim = vi.fn(async () => { throw new Error("private SQL state"); });
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "reconciliation_required" }); expect(f.queued).toHaveLength(0);
  });
  it("malformed/zero-count persistence acknowledgement is unknown rather than a fake queued success", async () => {
    const f = fixture(); f.repository.enqueue = vi.fn(async () => ({ status: "queued", batchId, count: 0 } as never));
    expect(await f.worker.runDue(f.selection)).toEqual({ status: "reconciliation_required" }); expect(f.repository.refuse).not.toHaveBeenCalled();
  });
});

describe("execute-only GCP claim adapter with a mocked executor (NOT PostgreSQL/RLS proof)", () => {
  it("uses parameterized exact functions, hashes contact, and forwards existing enqueue args once", async () => {
    const f = fixture(); const query = vi.fn().mockResolvedValueOnce({ rows: [{ result: { status: "claimed", token } }] })
      .mockResolvedValueOnce({ rows: [{ result: { status: "queued", batchId, count: 1 } }] });
    const repository = new CloudSqlReturnReminderRepository({ query } as PlatformSqlExecutor, () => f.env);
    expect(await createRewardsReturnReminders({ ...f.dependencies, repository }).runDue(f.selection)).toEqual({ status: "queued", batchId, count: 1 });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]![0]).toContain("messaging_return_reminder_claim($1::text");
    expect(query.mock.calls[0]![1][3]).toBe(hash(f.snapshot.recipient.email));
    expect(JSON.stringify(query.mock.calls[0])).not.toMatch(/synthetic@example.test|synthetic-exact-uid/);
    expect(query.mock.calls[1]![0]).toContain("messaging_return_reminder_enqueue($1::text");
    expect(JSON.parse(query.mock.calls[1]![1][2])).toMatchObject({ templateKey: "rewards-promotion-v1", createdBy: null });
  });
  it("refuses unavailable/malformed persistence and removes raw SQL error details", async () => {
    const f = fixture(); const query = vi.fn().mockRejectedValue(new Error("private SQL credentials"));
    const repository = new CloudSqlReturnReminderRepository({ query } as PlatformSqlExecutor, () => f.env);
    await expect(repository.refuse({ key: "a".repeat(64), token })).rejects.toThrow("Return reminder persistence unavailable.");
    query.mockResolvedValue({ rows: [{ result: { status: "queued", batchId, count: 0 } }] });
    expect(await createRewardsReturnReminders({ ...f.dependencies, repository }).runDue(f.selection)).toEqual({ status: "reconciliation_required" });
    delete f.env.REWARDS_RETURN_REMINDERS_ENABLED; query.mockClear();
    await expect(repository.claim({ key: "a".repeat(64), fingerprint: "b".repeat(64), memberId,
      contactDigest: "c".repeat(64), expiresAt: f.snapshot.campaign.windowEndsAt, limits: f.snapshot.campaign.timing })).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValue({ rows: [{ result: false }] });
    await expect(repository.refuse({ key: "a".repeat(64), token })).rejects.toThrow("Return reminder persistence unavailable.");
    expect(query).toHaveBeenCalledTimes(1);
  });
  it.each(["reminder gate", "supplier policy", "checked-in review"])("withdrawal of %s preserves exact definite-refusal cleanup and terminal replay", async withdrawal => {
    const f = fixture(); let state: "claimed" | "refused" | undefined;
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("messaging_return_reminder_claim")) {
        if (state === "refused") return { rows: [{ result: { status: "refused", code: "reminder_revoked" } }] };
        state = "claimed";
        if (withdrawal === "reminder gate") f.env.REWARDS_RETURN_REMINDERS_ENABLED = "false";
        if (withdrawal === "supplier policy") f.env.REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED = "false";
        if (withdrawal === "checked-in review") review.required = true;
        return { rows: [{ result: { status: "claimed", token } }] };
      }
      if (sql === "SELECT accqui_runtime.messaging_return_reminder_refuse($1::text,$2::uuid) AS result") {
        expect(state).toBe("claimed"); state = "refused";
        return { rows: [{ result: true }] };
      }
      throw new Error("Unexpected SQL; enqueue is not authorized.");
    });
    const repository = new CloudSqlReturnReminderRepository({ query } as PlatformSqlExecutor, () => f.env);
    try {
      const worker = createRewardsReturnReminders({ ...f.dependencies, repository });
      expect((await worker.runDue(f.selection)).status).toBe("refused");
      expect(state).toBe("refused"); expect(query).toHaveBeenCalledTimes(2);
      const key = planReturnReminder(f.selection, f.snapshot, f.clock()).key;
      expect(query.mock.calls[1]).toEqual(["SELECT accqui_runtime.messaging_return_reminder_refuse($1::text,$2::uuid) AS result", [key, token]]);
      const plan = planReturnReminder(f.selection, f.snapshot, f.clock());
      await expect(repository.claim({ key, fingerprint: plan.fingerprint, memberId, contactDigest: plan.contactDigest,
        expiresAt: plan.expiresAt, limits: plan.limits })).rejects.toThrow("Return reminder persistence unavailable.");
      await expect(repository.enqueue({ key, token, args: { templateKey: "rewards-promotion-v1", createdBy: null,
        recipients: [{ to: f.snapshot.recipient.email, vars: {}, entityType: "rewards_member", entityId: memberId }] },
        scheduledFor: plan.scheduledFor })).rejects.toThrow("Return reminder persistence unavailable.");
      expect(query).toHaveBeenCalledTimes(2);
      f.env.REWARDS_RETURN_REMINDERS_ENABLED = "true"; f.env.REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED = "true"; review.required = false;
      expect(await worker.runDue(f.selection)).toEqual({ status: "refused", code: "reminder_revoked" });
      expect(query).toHaveBeenCalledTimes(3);
      expect(query.mock.calls.every(call => !call[0].includes("enqueue"))).toBe(true);
    } finally { review.required = false; }
  });
  it("validates token-bound cleanup, sanitizes errors and never reads withdrawn admission policy", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ result: true }] });
    const environment = vi.fn(() => { throw new Error("Private policy reader failure"); });
    const repository = new CloudSqlReturnReminderRepository({ query } as PlatformSqlExecutor, environment);
    await repository.refuse({ key: "a".repeat(64), token });
    expect(environment).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledExactlyOnceWith("SELECT accqui_runtime.messaging_return_reminder_refuse($1::text,$2::uuid) AS result", ["a".repeat(64), token]);
    query.mockClear();
    for (const input of [{ key: "invalid", token }, { key: "a".repeat(64), token: "invalid" }, { key: "a".repeat(64), token, extra: true }]) {
      await expect(repository.refuse(input)).rejects.toThrow("Return reminder persistence unavailable.");
    }
    expect(query).not.toHaveBeenCalled();
    query.mockRejectedValue(new Error("Private SQL credentials"));
    await expect(repository.refuse({ key: "a".repeat(64), token })).rejects.toThrow(/^Return reminder persistence unavailable\.$/);
    expect(environment).not.toHaveBeenCalled();
  });
  it("withdrawal during an attempted/uncertain enqueue never invokes even ungated cleanup", async () => {
    const f = fixture();
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("messaging_return_reminder_claim")) return { rows: [{ result: { status: "claimed", token } }] };
      if (sql.includes("messaging_return_reminder_enqueue")) {
        f.env.REWARDS_RETURN_REMINDERS_ENABLED = "false";
        throw new Error("Private SQL transport outcome");
      }
      throw new Error("Cleanup after unknown enqueue is forbidden.");
    });
    const repository = new CloudSqlReturnReminderRepository({ query } as PlatformSqlExecutor, () => f.env);
    expect(await createRewardsReturnReminders({ ...f.dependencies, repository }).runDue(f.selection)).toEqual({ status: "reconciliation_required" });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.some(call => call[0].includes("refuse"))).toBe(false);
  });
});
