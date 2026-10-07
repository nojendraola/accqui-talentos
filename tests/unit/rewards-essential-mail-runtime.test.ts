// Mocked Rewards dispatch boundary only: no database, provider or hosted delivery.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";

const seams = vi.hoisted(() => ({
  override: vi.fn(), suppression: vi.fn(), render: vi.fn(), provider: vi.fn(),
  executor: vi.fn(), authority: vi.fn(), eligible: vi.fn(), settle: vi.fn(),
}));
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: seams.executor }));
vi.mock("@/lib/messaging/cloud-sql", () => ({
  CloudSqlMessagingRepository: class {
    getTemplateOverride = seams.override;
    isEmailSuppressed = seams.suppression;
  },
}));
vi.mock("@/lib/email/template-loader", () => ({ renderWithVerifiedOverride: seams.render }));
vi.mock("@/lib/messaging/rewards-essential-mail-provider", () => ({
  sendRewardsEssentialMail: seams.provider,
}));
vi.mock("@/lib/messaging/rewards-essential-mail-authority", () => ({
  createRewardsEssentialMailAuthority: seams.authority,
}));

import { createRewardsEssentialMailRuntime } from "@/lib/messaging/rewards-essential-mail-runtime";

const NOW = new Date("2026-10-07T12:00:00.000Z");
const CUTOFF = "2026-10-07T11:00:00.000Z";
const ID = "11111111-1111-4111-8111-111111111111";
const RECIPIENT = "22222222-2222-4222-8222-222222222222";
const CLAIM = "33333333-3333-4333-8333-333333333333";
const VOUCHER = "44444444-4444-4444-8444-444444444444";
const SECOND_VOUCHER = "55555555-5555-4555-8555-555555555555";
const CLAIM_SQL = "SELECT * FROM accqui_runtime.messaging_rewards_essential_claim($1::timestamptz,$2::text,$3::integer)";
const SETTLE_SQL = "SELECT accqui_runtime.messaging_rewards_essential_settle($1::uuid,$2::uuid,$3::text,$4::text) AS settled";
const ENQUEUE_SQL = "SELECT accqui_runtime.messaging_rewards_essential_enqueue($1::text,$2::uuid,$3::text,$4::jsonb,$5::timestamptz) AS result";
const rendered = { subject: "[TEST] Rewards fixture", html: "<p>TEST ONLY</p>", text: "TEST ONLY" };
const enabled = (): Record<string, string | undefined> => ({
  REWARDS_ESSENTIAL_MAIL_ENABLED: "true",
  REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: CUTOFF,
  ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql",
  ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true", ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
  ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "true",
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
  ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-production",
  ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-prod@accqui-rewards-production.iam.gserviceaccount.com",
  OUTBOX_ENABLED: "false",
});
function voucherVars() {
  return { recipientName: "Synthetic Member", vouchers: [{ code: "TEST-NOT-VALID", partnerName: "Synthetic Business",
    offerTitle: "TEST ONLY", terms: "Synthetic fixture; not redeemable" }] };
}
function claimed(patch: Record<string, unknown> = {}) {
  return { id: ID, template_key: "offer-vouchers", to_email: "fixture@example.test",
    vars: { ...voucherVars(), _rewardsVoucherIds: [VOUCHER] },
    entity_type: "offer_recipient", entity_id: RECIPIENT, attempts: 1,
    created_at: "2026-10-07T11:30:00.000Z", scheduled_for: "2026-10-07T11:30:00.000Z",
    claim_token: CLAIM, ...patch };
}
function harness(patch: Record<string, unknown> = {}, environment = enabled()) {
  const query = vi.fn().mockImplementation(async (text: string) => {
    if (text === CLAIM_SQL) return { rows: [claimed(patch)] };
    if (text === SETTLE_SQL) return { rows: [{ settled: true }] };
    throw new Error("Unexpected query: only the dedicated lane is mocked");
  });
  const render = vi.fn().mockResolvedValue(rendered);
  const suppression = vi.fn().mockResolvedValue(false);
  const deliver = vi.fn().mockResolvedValue({ outcome: "sent", providerMessageId: "fixture-provider-id" });
  const authority = { eligible: vi.fn().mockResolvedValue(true), settle: vi.fn().mockResolvedValue(true) };
  const runtime = createRewardsEssentialMailRuntime({ environment: () => environment, now: () => NOW,
    sql: { query } as PlatformSqlExecutor, render, suppression, deliver, authority });
  return { runtime, query, render, suppression, deliver, environment, authority };
}
function voucher() {
  return { recipientId: RECIPIENT, to: "fixture@example.test", vars: voucherVars(), voucherIds: [VOUCHER],
    occurrenceKey: `offer-vouchers:${RECIPIENT}:fixture-issuance-v1` };
}

describe("Rewards-only essential mail runtime", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network forbidden in mocked tests")));
    seams.override.mockResolvedValue(null);
    seams.suppression.mockResolvedValue(false);
    seams.render.mockReturnValue(rendered);
    seams.provider.mockResolvedValue({ outcome: "sent", providerMessageId: "fixture-provider-id" });
    seams.eligible.mockResolvedValue(true);
    seams.settle.mockResolvedValue(true);
    seams.authority.mockReturnValue({ eligible: seams.eligible, settle: seams.settle });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("does not claim or send when default-off", async () => {
    const h = harness({}, { ...enabled(), REWARDS_ESSENTIAL_MAIL_ENABLED: undefined });
    await expect(h.runtime.dispatch()).resolves.toEqual({ enabled: false, processed: 0, sent: 0, blocked: 0, unsettled: 0 });
    await expect(h.runtime.sendVoucher(voucher())).resolves.toBe("skipped");
    expect(h.query).not.toHaveBeenCalled();
    expect(h.deliver).not.toHaveBeenCalled();
    expect(h.authority.eligible).not.toHaveBeenCalled();
    expect(h.authority.settle).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["ACCQUI_PRODUCT_SURFACE", "careers"], ["NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers"],
    ["ACCQUI_REWARDS_MESSAGING_STORE", "supabase"], ["ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED", "false"],
    ["ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED", "false"], ["OUTBOX_ENABLED", "true"],
    ["REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT", "2026-10-08T12:00:00.000Z"],
  ])("refuses invalid configuration %s before any SQL", async (key, value) => {
    const h = harness({}, { ...enabled(), [key]: value });
    expect((await h.runtime.dispatch()).enabled).toBe(false);
    expect(h.query).not.toHaveBeenCalled();
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it("claims only the dedicated lane, then settles the exact token once", async () => {
    const h = harness();
    await expect(h.runtime.dispatch()).resolves.toEqual({ enabled: true, processed: 1, sent: 1, blocked: 0, unsettled: 0 });
    expect(h.query.mock.calls).toEqual([
      [CLAIM_SQL, [CUTOFF, null, 5]], [SETTLE_SQL, [ID, CLAIM, "sent", "fixture-provider-id"]],
    ]);
    expect(h.deliver).toHaveBeenCalledExactlyOnceWith({ to: "fixture@example.test",
      deliveryKey: createHash("sha256").update(ID).digest("hex"), rendered });
    expect(h.suppression).toHaveBeenCalledTimes(2);
    const context = { recipientId: RECIPIENT, email: "fixture@example.test", recipientName: "Synthetic Member",
      vouchers: [{ id: VOUCHER, ...voucherVars().vouchers[0] }] };
    expect(h.authority.eligible.mock.calls).toEqual([[context], [context]]);
    expect(h.authority.settle).toHaveBeenCalledExactlyOnceWith({ recipientId: RECIPIENT, voucherIds: [VOUCHER],
      outcome: "sent", providerMessageId: "fixture-provider-id" });
    expect(h.authority.eligible.mock.invocationCallOrder[0]).toBeLessThan(h.render.mock.invocationCallOrder[0]);
    expect(h.render.mock.invocationCallOrder[0]).toBeLessThan(h.authority.eligible.mock.invocationCallOrder[1]);
    expect(h.authority.eligible.mock.invocationCallOrder[1]).toBeLessThan(h.deliver.mock.invocationCallOrder[0]);
    expect(h.deliver.mock.invocationCallOrder[0]).toBeLessThan(h.authority.settle.mock.invocationCallOrder[0]);
    expect(h.authority.settle.mock.invocationCallOrder[0]).toBeLessThan(h.query.mock.invocationCallOrder[1]);
    expect(seams.executor).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("accepts SQL timestamps as Dates as well as ISO strings", async () => {
    const h = harness({ created_at: new Date("2026-10-07T11:30:00Z"), scheduled_for: new Date("2026-10-07T11:30:00Z") });
    expect((await h.runtime.dispatch()).sent).toBe(1);
  });

  it("an empty claim does not recover or inspect the legacy mixed queue", async () => {
    const h = harness(); h.query.mockResolvedValue({ rows: [] });
    expect(await h.runtime.dispatch()).toEqual({ enabled: true, processed: 0, sent: 0, blocked: 0, unsettled: 0 });
    expect(h.query).toHaveBeenCalledExactlyOnceWith(CLAIM_SQL, [CUTOFF, null, 5]);
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it.each([0, 2, -1, "1", null])("refuses a claim with attempts %s", async attempts => {
    const h = harness({ attempts }); await h.runtime.dispatch();
    expect(h.deliver).not.toHaveBeenCalled();
    expect(h.query).toHaveBeenLastCalledWith(SETTLE_SQL, [ID, CLAIM, "blocked", null]);
  });

  it.each([
    { id: "not-a-uuid" }, { claim_token: "not-a-uuid" },
    { template_key: "rewards-promotion-v1" }, { template_key: "unknown" },
    { template_key: "password-reset", entity_type: "applicant" },
    { entity_type: "applicant" }, { entity_id: "not-a-uuid" },
    { created_at: "2026-10-07T10:59:59Z" }, { scheduled_for: "2026-10-08T11:30:00Z" },
    { created_at: "invalid" }, { vars: null }, { vars: [] }, { vars: "untrusted" },
  ])("blocks an invalid or unreviewed claim %j with zero delivery calls", async patch => {
    const h = harness(patch); const result = await h.runtime.dispatch();
    expect(h.deliver).not.toHaveBeenCalled(); expect(h.render).not.toHaveBeenCalled();
    expect(result).toMatchObject({ processed: 1, sent: 0, blocked: 1 });
  });

  it("holds stale claims rather than sending them", async () => {
    const environment = { ...enabled(), REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: "2026-10-01T00:00:00Z" };
    const h = harness({ created_at: "2026-10-06T11:59:59Z", scheduled_for: "2026-10-06T11:59:59Z" }, environment);
    expect((await h.runtime.dispatch()).blocked).toBe(1);
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it.each([
    { _rewardsVoucherIds: undefined }, { _rewardsVoucherIds: [] }, { _rewardsVoucherIds: ["invalid"] },
    { _rewardsVoucherIds: [VOUCHER, VOUCHER], vouchers: [...voucherVars().vouchers, ...voucherVars().vouchers] },
    { _rewardsVoucherIds: [VOUCHER, SECOND_VOUCHER] }, { recipientName: null },
    { vouchers: null }, { vouchers: [[]] }, { vouchers: [null] },
    { vouchers: [{ ...voucherVars().vouchers[0], code: 10 }] },
    { vouchers: [{ ...voucherVars().vouchers[0], partnerName: null }] },
    { vouchers: [{ ...voucherVars().vouchers[0], offerTitle: undefined }] },
    { vouchers: [{ ...voucherVars().vouchers[0], terms: false }] },
  ])("malformed private voucher provenance fails before authority or provider (case %#)", async patch => {
    const h = harness({ vars: { ...voucherVars(), _rewardsVoucherIds: [VOUCHER], ...patch } });
    expect((await h.runtime.dispatch()).blocked).toBe(1);
    expect(h.authority.eligible).not.toHaveBeenCalled(); expect(h.authority.settle).not.toHaveBeenCalled();
    expect(h.render).not.toHaveBeenCalled(); expect(h.deliver).not.toHaveBeenCalled();
  });

  it.each(["consent withdrawn", "contact changed", "voucher void", "voucher redeemed", "voucher expired"])(
    "%s refused by first authority check blocks all rendering and delivery", async reason => {
      const h = harness(); h.authority.eligible.mockResolvedValue(false);
      expect((await h.runtime.dispatch()).blocked, reason).toBe(1);
      expect(h.authority.eligible).toHaveBeenCalledOnce(); expect(h.authority.settle).not.toHaveBeenCalled();
      expect(h.render).not.toHaveBeenCalled(); expect(h.deliver).not.toHaveBeenCalled();
      expect(h.query).toHaveBeenLastCalledWith(SETTLE_SQL, [ID, CLAIM, "blocked", null]);
    },
  );

  it.each(["consent withdrawn", "contact changed", "voucher void", "voucher redeemed", "voucher expired"])(
    "%s refused by post-render authority check prevents provider HTTP", async reason => {
      const h = harness(); h.authority.eligible.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      expect((await h.runtime.dispatch()).blocked, reason).toBe(1);
      expect(h.authority.eligible).toHaveBeenCalledTimes(2); expect(h.render).toHaveBeenCalledOnce();
      expect(h.deliver).not.toHaveBeenCalled(); expect(h.authority.settle).not.toHaveBeenCalled();
      expect(h.query).toHaveBeenLastCalledWith(SETTLE_SQL, [ID, CLAIM, "blocked", null]);
    },
  );

  it("a consent change during rendering cannot inherit the earlier approval", async () => {
    const h = harness(); let consent = true;
    h.authority.eligible.mockImplementation(async () => consent);
    h.render.mockImplementation(async () => { consent = false; return rendered; });
    expect((await h.runtime.dispatch()).blocked).toBe(1);
    expect(h.authority.eligible).toHaveBeenCalledTimes(2);
    expect(h.deliver).not.toHaveBeenCalled(); expect(h.authority.settle).not.toHaveBeenCalled();
  });

  it.each(["before render", "after render"])("authority unavailable %s never falls back to stale data", async phase => {
    const h = harness();
    if (phase === "before render") h.authority.eligible.mockRejectedValueOnce(new Error("Authority unavailable"));
    else h.authority.eligible.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("Authority unavailable"));
    expect((await h.runtime.dispatch()).blocked).toBe(1);
    expect(h.deliver).not.toHaveBeenCalled(); expect(h.authority.settle).not.toHaveBeenCalled();
    expect(h.render).toHaveBeenCalledTimes(phase === "before render" ? 0 : 1);
  });

  it("rechecks every voucher and relays the exact accepted ID set, never a subset", async () => {
    const vars = { ...voucherVars(), _rewardsVoucherIds: [VOUCHER, SECOND_VOUCHER],
      vouchers: [voucherVars().vouchers[0], { ...voucherVars().vouchers[0], code: "TEST-SECOND-NOT-VALID" }] };
    const h = harness({ vars });
    expect((await h.runtime.dispatch()).sent).toBe(1);
    for (const [context] of h.authority.eligible.mock.calls) {
      expect(context.vouchers.map((item: { id: string }) => item.id)).toEqual([VOUCHER, SECOND_VOUCHER]);
    }
    expect(h.authority.settle).toHaveBeenCalledExactlyOnceWith({ recipientId: RECIPIENT,
      voucherIds: [VOUCHER, SECOND_VOUCHER], outcome: "sent", providerMessageId: "fixture-provider-id" });
  });

  it.each(["suppressed", "suppression unavailable", "paused", "render unavailable"])("%s results in zero provider calls", async reason => {
    const h = harness();
    if (reason === "suppressed") h.suppression.mockResolvedValue(true);
    if (reason === "suppression unavailable") h.suppression.mockRejectedValue(new Error("Read refused"));
    if (reason === "paused") h.render.mockResolvedValue(null);
    if (reason === "render unavailable") h.render.mockRejectedValue(new Error("Read refused"));
    expect((await h.runtime.dispatch()).blocked).toBe(1);
    expect(h.deliver).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("rechecks suppression immediately before delivery", async () => {
    const h = harness(); h.suppression.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect((await h.runtime.dispatch()).blocked).toBe(1); expect(h.render).toHaveBeenCalledOnce();
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it("rechecks the kill switch after rendering", async () => {
    const h = harness();
    h.render.mockImplementation(async () => { h.environment.REWARDS_ESSENTIAL_MAIL_ENABLED = "false"; return rendered; });
    expect((await h.runtime.dispatch()).blocked).toBe(1); expect(h.deliver).not.toHaveBeenCalled();
  });

  it("rechecks the activation cutoff after rendering", async () => {
    const h = harness();
    h.render.mockImplementation(async () => { h.environment.REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT = NOW.toISOString(); return rendered; });
    expect((await h.runtime.dispatch()).blocked).toBe(1);
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it("rechecks the full freshness window after the final awaited suppression read", async () => {
    const environment = { ...enabled(), REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: "2026-10-01T00:00:00Z" };
    const h = harness({ created_at: "2026-10-06T12:00:00Z", scheduled_for: "2026-10-06T12:00:00Z" }, environment);
    let current = NOW;
    const runtime = createRewardsEssentialMailRuntime({ environment: () => environment, now: () => current,
      sql: { query: h.query } as PlatformSqlExecutor, render: h.render, deliver: h.deliver,
      authority: h.authority,
      suppression: async () => { if (h.render.mock.calls.length) current = new Date(NOW.getTime() + 1); return false; },
    });
    expect((await runtime.dispatch()).blocked).toBe(1);
    expect(h.render).toHaveBeenCalledOnce();
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it.each(["blocked", "throw"])("provider %s settles blocked without retrying", async outcome => {
    const h = harness();
    if (outcome === "throw") h.deliver.mockRejectedValue(new Error("Unknown provider outcome"));
    else h.deliver.mockResolvedValue({ outcome: "blocked", code: "provider_reconciliation_required" });
    expect((await h.runtime.dispatch()).blocked).toBe(1);
    expect(h.deliver).toHaveBeenCalledOnce(); expect(h.query).toHaveBeenCalledTimes(2);
    expect(h.query).toHaveBeenLastCalledWith(SETTLE_SQL, [ID, CLAIM, "blocked", null]);
    expect(h.authority.settle).not.toHaveBeenCalled();
  });

  it.each(["false", "missing", "throw"])("settlement %s is unsettled and never retries the provider or write", async outcome => {
    const h = harness();
    h.query.mockImplementation(async (text: string) => {
      if (text === CLAIM_SQL) return { rows: [claimed()] };
      if (outcome === "throw") throw new Error("Settlement unavailable");
      return { rows: outcome === "missing" ? [] : [{ settled: false }] };
    });
    expect(await h.runtime.dispatch()).toEqual({ enabled: true, processed: 1, sent: 0, blocked: 0, unsettled: 1 });
    expect(h.deliver).toHaveBeenCalledOnce(); expect(h.query).toHaveBeenCalledTimes(2);
    expect(h.authority.settle).toHaveBeenCalledOnce();
  });

  it.each(["refused", "unavailable"])("accepted provider delivery with authority relay %s stays unsettled and makes no SQL settlement", async failure => {
    const h = harness();
    if (failure === "refused") h.authority.settle.mockResolvedValue(false);
    else h.authority.settle.mockRejectedValue(new Error("Authority relay unavailable"));
    expect(await h.runtime.dispatch()).toEqual({ enabled: true, processed: 1, sent: 0, blocked: 0, unsettled: 1 });
    expect(h.deliver).toHaveBeenCalledOnce(); expect(h.authority.settle).toHaveBeenCalledOnce();
    expect(h.query).toHaveBeenCalledExactlyOnceWith(CLAIM_SQL, [CUTOFF, null, 5]);
  });

  it("a claim read failure propagates without delivery or fallback queries", async () => {
    const h = harness(); h.query.mockRejectedValue(new Error("Dedicated claim unavailable"));
    await expect(h.runtime.dispatch()).rejects.toThrow("Dedicated claim unavailable");
    expect(h.query).toHaveBeenCalledOnce(); expect(h.deliver).not.toHaveBeenCalled();
  });

  it("rejects an untrusted occurrence selector without SQL", async () => {
    const h = harness(); await expect(h.runtime.dispatch("arbitrary-recipient")).rejects.toThrow("rewards_mail_key_invalid");
    expect(h.query).not.toHaveBeenCalled(); expect(h.deliver).not.toHaveBeenCalled();
  });

  it("a previously sent occurrence performs only the identical status lookup", async () => {
    const h = harness(); const input = voucher(); h.query.mockResolvedValue({ rows: [{ result: { status: "sent", id: ID } }] });
    expect(await h.runtime.sendVoucher(input)).toBe("sent"); expect(await h.runtime.sendVoucher(input)).toBe("sent");
    const key = createHash("sha256").update(input.occurrenceKey).digest("hex");
    expect(h.query.mock.calls).toEqual(Array.from({ length: 2 }, () =>
      [ENQUEUE_SQL, [key, RECIPIENT, input.to, JSON.stringify({ ...input.vars, _rewardsVoucherIds: input.voucherIds }), CUTOFF]]));
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it.each(["sending", "blocked"])("an occurrence with status %s stays pending and never replays", async status => {
    const h = harness(); h.query.mockResolvedValue({ rows: [{ result: { status } }] });
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending"); expect(h.query).toHaveBeenCalledOnce();
    expect(h.query).toHaveBeenCalledWith(ENQUEUE_SQL, expect.any(Array)); expect(h.deliver).not.toHaveBeenCalled();
    expect(h.authority.eligible).not.toHaveBeenCalled(); expect(h.authority.settle).not.toHaveBeenCalled();
  });

  it.each(["conflict", "unknown"])("a conflicting occurrence fails and an unknown response stays pending (%s)", async status => {
    const h = harness(); h.query.mockResolvedValue({ rows: [{ result: { status } }] });
    expect(await h.runtime.sendVoucher(voucher())).toBe(status === "conflict" ? "failed" : "pending");
    expect(h.query).toHaveBeenCalledExactlyOnceWith(ENQUEUE_SQL, expect.any(Array));
    expect(h.deliver).not.toHaveBeenCalled(); expect(h.authority.settle).not.toHaveBeenCalled();
  });

  it.each(["queued", "sending", "blocked"])("post-dispatch occurrence %s remains pending, not a definitive failure", async status => {
    const h = harness(); let lookups = 0;
    h.query.mockImplementation(async (text: string) => {
      if (text === ENQUEUE_SQL) return { rows: [{ result: { status: ++lookups === 1 ? "queued" : status, id: ID } }] };
      if (text === CLAIM_SQL) return { rows: [] };
      throw new Error("Unexpected settlement");
    });
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(h.query.mock.calls.map(([text]) => text)).toEqual([ENQUEUE_SQL, CLAIM_SQL, ENQUEUE_SQL]);
    expect(h.deliver).not.toHaveBeenCalled(); expect(h.authority.settle).not.toHaveBeenCalled();
  });

  it.each(["refused", "unavailable"])("authority relay %s cannot cause a resend or SQL acknowledgement on occurrence replay", async failure => {
    const h = harness(); let status = "queued";
    if (failure === "refused") h.authority.settle.mockResolvedValue(false);
    else h.authority.settle.mockRejectedValue(new Error("Relay response unavailable"));
    h.query.mockImplementation(async (text: string) => {
      if (text === ENQUEUE_SQL) return { rows: [{ result: { status, id: ID } }] };
      if (text === CLAIM_SQL) { status = "sending"; return { rows: [claimed()] }; }
      throw new Error("SQL settlement must not run before relay acknowledgement");
    });
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(h.deliver).toHaveBeenCalledOnce(); expect(h.authority.settle).toHaveBeenCalledOnce();
    expect(h.query.mock.calls.filter(([text]) => text === CLAIM_SQL)).toHaveLength(1);
    expect(h.query.mock.calls.filter(([text]) => text === SETTLE_SQL)).toHaveLength(0);
    expect(h.query.mock.calls.filter(([text]) => text === ENQUEUE_SQL)).toHaveLength(3);
  });

  it.each(["blocked", "throw"])("unknown provider %s remains pending without an authority relay or replay", async failure => {
    const h = harness(); let status = "queued";
    if (failure === "blocked") h.deliver.mockResolvedValue({ outcome: "blocked", code: "provider_reconciliation_required" });
    else h.deliver.mockRejectedValue(new Error("Acceptance response unavailable"));
    h.query.mockImplementation(async (text: string) => {
      if (text === ENQUEUE_SQL) return { rows: [{ result: { status, id: ID } }] };
      if (text === CLAIM_SQL) { status = "sending"; return { rows: [claimed()] }; }
      if (text === SETTLE_SQL) { status = "blocked"; return { rows: [{ settled: true }] }; }
      throw new Error("Unreviewed lane");
    });
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(h.deliver).toHaveBeenCalledOnce(); expect(h.authority.settle).not.toHaveBeenCalled();
    expect(h.query.mock.calls.filter(([text]) => text === CLAIM_SQL)).toHaveLength(1);
    expect(h.query.mock.calls.filter(([text]) => text === SETTLE_SQL)).toEqual([
      [SETTLE_SQL, [ID, CLAIM, "blocked", null]],
    ]);
  });

  it("enqueue always pins the supplied private voucher IDs over untrusted vars", async () => {
    const h = harness(); h.query.mockResolvedValue({ rows: [{ result: { status: "sending", id: ID } }] });
    const input = { ...voucher(), vars: { ...voucherVars(), _rewardsVoucherIds: [SECOND_VOUCHER] } };
    expect(await h.runtime.sendVoucher(input)).toBe("pending");
    const [, values] = h.query.mock.calls[0];
    expect(JSON.parse(values[3] as string)).toEqual({ ...voucherVars(), _rewardsVoucherIds: [VOUCHER] });
    expect(h.deliver).not.toHaveBeenCalled();
  });

  it.each([
    { voucherIds: [] }, { voucherIds: ["invalid"] }, { voucherIds: [VOUCHER, VOUCHER] },
    { voucherIds: Array.from({ length: 21 }, (_, index) => `66666666-6666-4666-8666-${(index + 1).toString(16).padStart(12, "0")}`) },
  ])(
    "enqueue rejects an invalid or oversized private ID set (case %#)", async ({ voucherIds }) => {
      const h = harness(); expect(await h.runtime.sendVoucher({ ...voucher(), voucherIds })).toBe("failed");
      expect(h.query).not.toHaveBeenCalled(); expect(h.authority.eligible).not.toHaveBeenCalled();
      expect(h.authority.settle).not.toHaveBeenCalled(); expect(h.deliver).not.toHaveBeenCalled();
    },
  );

  it("binds enqueue, claim and final status lookup to the same occurrence hash", async () => {
    const h = harness(); const input = voucher(); let lookups = 0;
    h.query.mockImplementation(async (text: string) => {
      if (text === ENQUEUE_SQL) return { rows: [{ result: { status: ++lookups === 1 ? "queued" : "sent", id: ID } }] };
      if (text === CLAIM_SQL) return { rows: [claimed()] };
      if (text === SETTLE_SQL) return { rows: [{ settled: true }] };
      throw new Error("Unreviewed lane");
    });
    expect(await h.runtime.sendVoucher(input)).toBe("sent");
    const key = createHash("sha256").update(input.occurrenceKey).digest("hex");
    expect(h.query.mock.calls.map(([text]) => text)).toEqual([ENQUEUE_SQL, CLAIM_SQL, SETTLE_SQL, ENQUEUE_SQL]);
    expect(h.query).toHaveBeenNthCalledWith(2, CLAIM_SQL, [CUTOFF, key, 1]);
    expect(h.query.mock.calls[0]).toEqual(h.query.mock.calls[3]); expect(h.deliver).toHaveBeenCalledOnce();
  });

  it("holds an enqueue whose commit response is lost without claiming or delivering", async () => {
    const h = harness();
    h.query.mockRejectedValue(new Error("Synthetic enqueue response unavailable"));
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(h.query).toHaveBeenCalledOnce(); expect(h.deliver).not.toHaveBeenCalled();
  });

  it("keeps a lost final status response pending after confirmed delivery and settlement", async () => {
    const h = harness(); let lookups = 0;
    h.query.mockImplementation(async (text: string) => {
      if (text === ENQUEUE_SQL) {
        if (++lookups === 1) return { rows: [{ result: { status: "queued", id: ID } }] };
        throw new Error("Synthetic final response unavailable");
      }
      if (text === CLAIM_SQL) return { rows: [claimed()] };
      if (text === SETTLE_SQL) return { rows: [{ settled: true }] };
      throw new Error("Unreviewed lane");
    });
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(h.deliver).toHaveBeenCalledOnce(); expect(h.authority.settle).toHaveBeenCalledOnce();
    expect(h.query.mock.calls.map(([text]) => text)).toEqual([ENQUEUE_SQL, CLAIM_SQL, SETTLE_SQL, ENQUEUE_SQL]);
  });

  it("a failed settlement leaves the occurrence sending; a repeat cannot claim or deliver it again", async () => {
    const h = harness(); let status = "queued";
    h.query.mockImplementation(async (text: string) => {
      if (text === ENQUEUE_SQL) return { rows: [{ result: { status, id: ID } }] };
      if (text === CLAIM_SQL) { status = "sending"; return { rows: [claimed()] }; }
      throw new Error("Settlement failed after provider acceptance");
    });
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(await h.runtime.sendVoucher(voucher())).toBe("pending");
    expect(h.deliver).toHaveBeenCalledOnce();
    expect(h.query.mock.calls.filter(([text]) => text === CLAIM_SQL)).toHaveLength(1);
    expect(h.query.mock.calls.filter(([text]) => text === SETTLE_SQL)).toHaveLength(1);
  });

  it.each([
    { recipientId: "invalid" }, { occurrenceKey: "unbound-occurrence" },
    { occurrenceKey: "offer-vouchers:44444444-4444-4444-8444-444444444444:fixture" },
  ])("refuses an occurrence not bound to the trusted recipient %j", async patch => {
    const h = harness(); expect(await h.runtime.sendVoucher({ ...voucher(), ...patch })).toBe("failed");
    expect(h.query).not.toHaveBeenCalled(); expect(h.deliver).not.toHaveBeenCalled();
  });

  it("a paused default renderer never reaches the provider", async () => {
    const h = harness(); seams.override.mockResolvedValue({ disabled: true });
    const runtime = createRewardsEssentialMailRuntime({ environment: () => enabled(), now: () => NOW,
      sql: { query: h.query } as PlatformSqlExecutor, authority: h.authority });
    expect((await runtime.dispatch()).blocked).toBe(1);
    expect(seams.render).not.toHaveBeenCalled(); expect(seams.provider).not.toHaveBeenCalled();
  });

  it("the default renderer uses the successfully read SQL override directly, synchronously", async () => {
    const h = harness(); const override = { disabled: false, subjectOverride: "TEST OVERRIDE" };
    seams.override.mockResolvedValue(override);
    const runtime = createRewardsEssentialMailRuntime({ environment: () => enabled(), now: () => NOW,
      sql: { query: h.query } as PlatformSqlExecutor });
    expect((await runtime.dispatch()).sent).toBe(1);
    expect(seams.authority).toHaveBeenCalledExactlyOnceWith({ environment: expect.any(Function) });
    expect(seams.eligible).toHaveBeenCalledTimes(2); expect(seams.settle).toHaveBeenCalledOnce();
    expect(seams.override.mock.calls).toEqual([["offer-vouchers"], ["offer-vouchers"]]);
    expect(seams.render).toHaveBeenCalledExactlyOnceWith("offer-vouchers", claimed().vars, override);
    expect(seams.render.mock.results[0].value).toEqual(rendered);
    expect(seams.render.mock.results[0].value).not.toBeInstanceOf(Promise);
    expect(seams.provider).toHaveBeenCalledOnce();
  });

  it("a changed SQL override after pure rendering blocks delivery even if still enabled", async () => {
    const h = harness();
    seams.override.mockResolvedValueOnce({ disabled: false, subjectOverride: "FIRST" })
      .mockResolvedValueOnce({ disabled: false, subjectOverride: "SECOND" });
    const runtime = createRewardsEssentialMailRuntime({ environment: () => enabled(), now: () => NOW,
      sql: { query: h.query } as PlatformSqlExecutor, authority: h.authority });
    expect((await runtime.dispatch()).blocked).toBe(1);
    expect(seams.render).toHaveBeenCalledOnce(); expect(seams.provider).not.toHaveBeenCalled();
    expect(h.authority.settle).not.toHaveBeenCalled();
  });

  it.each(["first override read", "second override read", "suppression read", "render read", "override changed"])("default seam fails closed on %s", async failure => {
    const h = harness();
    if (failure === "first override read") seams.override.mockRejectedValueOnce(new Error("Read unavailable"));
    if (failure === "second override read") seams.override.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("Read unavailable"));
    if (failure === "suppression read") seams.suppression.mockRejectedValueOnce(new Error("Read unavailable"));
    if (failure === "render read") seams.render.mockImplementationOnce(() => { throw new Error("Render unavailable"); });
    if (failure === "override changed") seams.override.mockResolvedValueOnce(null).mockResolvedValueOnce({ disabled: true });
    const runtime = createRewardsEssentialMailRuntime({ environment: () => enabled(), now: () => NOW,
      sql: { query: h.query } as PlatformSqlExecutor, authority: h.authority });
    expect((await runtime.dispatch()).blocked).toBe(1);
    expect(seams.provider).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});
