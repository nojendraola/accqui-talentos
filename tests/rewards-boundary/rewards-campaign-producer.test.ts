import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnqueueBatchArgs } from "@/lib/email/outbox";
import type { TemplateOverride } from "@/lib/messaging/contract";

const sender = vi.hoisted(() => ({ provider: vi.fn(), record: vi.fn(), override: vi.fn(), claim: vi.fn(), update: vi.fn() }));
vi.mock("resend", () => ({ Resend: class { emails = { send: sender.provider }; } }));
// Consent/provider behavior is isolated here; the real pre-claim selector is
// covered separately by rewards-outbox-store-guard.integration.test.ts.
vi.mock("@/lib/messaging", () => ({ resolveMessagingStore: () => "cloud-sql", messagingRepository: () => ({ recordSend: sender.record, getTemplateOverride: sender.override,
  claimDue: sender.claim, updateOutbox: sender.update }) }));
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: () => ({}) }));
vi.mock("@/lib/messaging/cloud-sql", () => ({
  CloudSqlMessagingRepository: class {
    claimDue = sender.claim;
    updateOutbox = sender.update;
  },
}));
vi.mock("@/lib/internal/cron-auth", () => ({ authorizeCronRequest: async () => true }));

// Offline owner-review seam only. Checked-in policy review remains required.
vi.mock("@/lib/legal/rewards-policies", () => ({ REWARDS_POLICIES_REQUIRE_REVIEW: false }));
import { createRewardsCampaignProducer, type RewardsCampaignRecipient } from "@/lib/messaging/rewards-campaign-producer";
import { rewardsPromotionReviewDigest, REWARDS_PROMOTIONAL_FROM } from "@/lib/email/rewards-promotional-template";
import { readMarketingUnsubscribeToken } from "@/lib/messaging/marketing-unsubscribe";
import type { MarketingEnvironment } from "@/lib/messaging/marketing-contract";
import * as dispatch from "@/lib/messaging/marketing-dispatch";
import { sendByTemplateKey } from "@/lib/email/resend";
import { POST } from "@/app/api/internal/outbox-dispatch/route";

const memberId = "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d";
const origin = "https://rewards.example.test";
const draft = { subject: "Synthetic Rewards update", heading: "Synthetic heading", message: "Offline draft for review." };
const ref = { memberId, uid: "synthetic-exact-uid" };
function fixture() {
  const env: Record<string, string | undefined> = {
    ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
    REWARDS_MARKETING_ENABLED: "true", REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true", REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true",
    REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED: "true", RESEND_FROM_EMAIL: REWARDS_PROMOTIONAL_FROM,
    REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: "d".repeat(64), REWARDS_CAMPAIGN_TEMPLATE_SHA256: rewardsPromotionReviewDigest(draft, origin),
    REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: origin, REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 31).toString("base64url"),
    ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql", ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true", ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform", ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
    ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-staging",
    ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
  };
  const contact: RewardsCampaignRecipient = { ...ref, contractVersion: 1, email: "synthetic@example.test", emailVerified: true, disabled: false };
  const deps = {
    environment: () => env as MarketingEnvironment,
    authorize: vi.fn(async () => ({ surface: "rewards" as const, capability: "promotional_email" as const, kind: "operator" as const, subject: "synthetic-operator" })),
    resolveRecipient: vi.fn(async () => contact),
    checkDispatch: vi.fn(async () => ({ allowed: true as const })),
    readOverride: vi.fn(async (): Promise<TemplateOverride | null> => null),
    enqueue: vi.fn<(args: EnqueueBatchArgs) => Promise<{ batchId: string; count: number }>>().mockResolvedValue({ batchId: "synthetic-batch", count: 1 }),
  };
  return { env, deps, producer: createRewardsCampaignProducer(deps) };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
async function preview(f: ReturnType<typeof fixture>) {
  const result = await f.producer.preview({ recipient: ref, draft });
  expect(result.status).toBe("preview");
  if (result.status !== "preview") throw new Error("Expected offline preview");
  return result;
}
describe("Rewards producer with injected server authority/contact (no hosted audience or delivery)", () => {
  it("previews without writes and explicitly queues only the freshly resolved member context", async () => {
    const f = fixture(); const p = await preview(f);
    expect(f.deps.enqueue).not.toHaveBeenCalled(); expect(p.reviewed).toBe(true);
    expect(p.rendered.html).toContain("logo-lockup-ink-on-white.png");
    const url = /href="([^"]+\/unsubscribe\?token=[^"]+)"/.exec(p.rendered.html)![1]!;
    expect(readMarketingUnsubscribeToken(new URL(url).searchParams.get("token")!, f.env)).toBe("synthetic@example.test");
    expect(p.rendered.text).toContain(`Unsubscribe from promotional emails: ${url}`);
    expect(p.headers["List-Unsubscribe"]).toBe(`<${url.replace("/unsubscribe", "/api/unsubscribe")}>`);
    expect(await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: true })).toEqual({ status: "queued", batchId: "synthetic-batch", count: 1 });
    expect(f.deps.resolveRecipient).toHaveBeenCalledTimes(2);
    const args = f.deps.enqueue.mock.calls[0]![0] as unknown as { recipients: Record<string, unknown>[] };
    expect(args.recipients[0]).toMatchObject({ to: "synthetic@example.test", entityType: "rewards_member", entityId: memberId });
    expect(JSON.stringify(args)).not.toMatch(/currentApprovedGrant|cookie|authorization|synthetic-exact-uid/);
  });
  it.each([undefined, "false", "TRUE", "1", " true "])("producer gate %s refuses before any authority read or write", async value => {
    const f = fixture(); f.env.REWARDS_CAMPAIGN_PRODUCER_ENABLED = value;
    expect(await f.producer.preview({ recipient: ref, draft })).toEqual({ status: "refused", code: "campaign_disabled" });
    expect(f.deps.authorize).not.toHaveBeenCalled(); expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it.each([
    { ACCQUI_PRODUCT_SURFACE: "careers", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers" },
    { NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "main" }, { ACCQUI_BROWSER_IDENTITY_MODE: "supabase" },
    { ACCQUI_REWARDS_MESSAGING_STORE: "supabase" }, { REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED: "false" },
    { RESEND_FROM_EMAIL: "Accqui <hello@accqui.com>" }, { REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: undefined },
  ])("invalid surface/provider/store/review/sender refuses %j", async changed => {
    const f = fixture(); Object.assign(f.env, changed);
    expect((await f.producer.preview({ recipient: ref, draft })).status).toBe("refused");
    expect(f.deps.authorize).not.toHaveBeenCalled(); expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("requires separate exact-true send gate and explicit confirmation; preview remains read-only", async () => {
    const f = fixture(); const p = await preview(f);
    f.env.REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED = undefined;
    expect((await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: true })).status).toBe("refused");
    f.env.REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED = "true";
    expect((await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: "true" as never })).status).toBe("refused");
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("missing server authority/source and raw callback exceptions refuse without writes", async () => {
    const f = fixture();
    for (const deps of [{ ...f.deps, authorize: undefined }, { ...f.deps, resolveRecipient: undefined },
      { ...f.deps, authorize: async () => { throw new Error("private credential detail"); } }]) {
      expect((await createRewardsCampaignProducer(deps).preview({ recipient: ref, draft })).status).toBe("refused");
    }
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it.each([{ uid: "different" }, { memberId: "6a75ebaa-2e08-4e7d-b270-a547b5216919" },
    { emailVerified: false }, { disabled: true }, { contractVersion: 2 }, { email: "bad\r\nBcc:other@example.test" }])("refuses untrusted current contact %j", async changed => {
    const f = fixture(); f.deps.resolveRecipient.mockResolvedValue({ ...ref, contractVersion: 1, email: "synthetic@example.test", emailVerified: true, disabled: false, ...changed } as never);
    expect((await f.producer.preview({ recipient: ref, draft })).status).toBe("refused");
    expect(f.deps.checkDispatch).not.toHaveBeenCalled(); expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("rejects browser email assertions and legacy IDs before source lookup", async () => {
    const f = fixture();
    for (const recipient of [{ ...ref, email: "synthetic@example.test" }, { memberId: "heard-edition-id", uid: ref.uid }]) {
      expect((await f.producer.preview({ recipient, draft })).status).toBe("refused");
    }
    expect(f.deps.resolveRecipient).not.toHaveBeenCalled();
  });
  it("changed current contact after preview requires a new explicit review", async () => {
    const f = fixture(); const p = await preview(f);
    f.deps.resolveRecipient.mockResolvedValue({ ...p.recipient, email: "changed@example.test" });
    expect(await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: true })).toEqual({ status: "refused", code: "campaign_preview_changed" });
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("unsigned draft preview reveals review digest, but unreviewed or altered bytes never queue", async () => {
    const f = fixture(); delete f.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256;
    const p = await preview(f); expect(p.reviewed).toBe(false);
    expect((await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: true })).status).toBe("refused");
    f.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256 = p.templateDigest;
    expect((await f.producer.explicitSend({ recipient: ref, draft: { ...draft, message: "Altered" }, previewDigest: p.previewDigest, confirm: true })).status).toBe("refused");
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("pause/replacement/read failure never falls back to code defaults", async () => {
    const f = fixture();
    f.deps.readOverride.mockResolvedValue({ disabled: true } as never);
    expect(await f.producer.preview({ recipient: ref, draft })).toEqual({ status: "refused", code: "campaign_template_paused" });
    f.deps.readOverride.mockResolvedValue({ disabled: false } as never);
    expect(await f.producer.preview({ recipient: ref, draft })).toEqual({ status: "refused", code: "campaign_template_unreviewed" });
    f.deps.readOverride.mockRejectedValue(new Error("private SQL"));
    expect(await f.producer.preview({ recipient: ref, draft })).toEqual({ status: "refused", code: "campaign_template_unavailable" });
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("rechecks permission at explicit send and stops on withdrawal/suppression/outage", async () => {
    const f = fixture(); const p = await preview(f);
    for (const code of ["marketing_consent_not_granted", "marketing_suppressed", "marketing_consent_unavailable"] as const) {
      f.deps.checkDispatch.mockResolvedValue({ allowed: false, code } as never);
      expect(await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: true })).toEqual({ status: "refused", code });
    }
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("a gate or template review changed during authority lookup cannot queue", async () => {
    const f = fixture(); const p = await preview(f);
    f.deps.checkDispatch.mockImplementation(async () => { f.env.REWARDS_CAMPAIGN_TEMPLATE_SHA256 = "e".repeat(64); return { allowed: true }; });
    expect((await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: true })).status).toBe("refused");
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("default promotional classification still refuses without live consent and suppression authority", async () => {
    const f = fixture();
    // Real classification with deliberately injected offline authority: never
    // initialize a Cloud SQL connector or ADC while testing an absent grant.
    const producer = createRewardsCampaignProducer({ ...f.deps, checkDispatch: dispatch.createMarketingDispatchCheck({
      environment: () => f.env, reviewed: () => true, gcpStore: () => true,
      suppression: () => ({ marketingSuppressionStatus: async () => ({ contractVersion: 1, suppressed: false }), suppressMarketingEmail: async () => {} }),
      permission: async input => ({ memberId: memberId, recipient: input.recipient, purpose: "promotional_email", documentSet: input.documentSet, currentApprovedGrant: false }),
    }) });
    const result = await producer.preview({ recipient: ref, draft });
    expect(result.status).toBe("refused");
    expect(result).toEqual({ status: "refused", code: "marketing_consent_not_granted" });
    expect(f.deps.enqueue).not.toHaveBeenCalled();
  });
  it("enqueue failure is finite and never claims a queued batch or provider acceptance", async () => {
    const f = fixture(); const p = await preview(f); f.deps.enqueue.mockRejectedValue(new Error("private storage error"));
    expect(await f.producer.explicitSend({ recipient: ref, draft, previewDigest: p.previewDigest, confirm: true })).toEqual({ status: "refused", code: "campaign_enqueue_unavailable" });
  });
});

describe("new promotional template at the existing sender choke point, mocked provider", () => {
  async function senderFixture() {
    const f = fixture(); const p = await preview(f);
    for (const [key, value] of Object.entries(f.env)) vi.stubEnv(key, value);
    vi.stubEnv("RESEND_API_KEY", "synthetic-not-a-key");
    sender.provider.mockReset().mockResolvedValue({ data: { id: "synthetic-acceptance" }, error: null });
    sender.override.mockReset().mockResolvedValue(null); sender.record.mockReset().mockResolvedValue(undefined);
    const check = vi.spyOn(dispatch, "checkMarketingDispatch").mockResolvedValue({ allowed: true });
    const url = /href="([^"]+\/unsubscribe\?token=[^"]+)"/.exec(p.rendered.html)![1]!;
    return { f, p, check, vars: { draft, unsubscribeUrl: url, templateDigest: p.templateDigest } };
  }
  it("provider payload has reviewed visible body links, signed native headers, pinned sender and stable key", async () => {
    const { p, vars } = await senderFixture();
    expect(await sendByTemplateKey("rewards-promotion-v1", p.recipient.email, vars,
      { entityType: "rewards_member", entityId: memberId, idempotencyKey: "synthetic-stable-row" })).toBe("sent");
    expect(sender.provider).toHaveBeenCalledWith(expect.objectContaining({ from: REWARDS_PROMOTIONAL_FROM, replyTo: "support@accqui.com",
      html: p.rendered.html, text: p.rendered.text, headers: p.headers }), { idempotencyKey: "synthetic-stable-row" });
    expect(sender.override).toHaveBeenCalledTimes(2);
  });
  it("dispatcher passes a stable campaign row provider key without changing member attribution", async () => {
    const { p, vars } = await senderFixture(); vi.stubEnv("OUTBOX_ENABLED", "true");
    sender.claim.mockResolvedValue({ recovered: 0, rows: [{ id: "synthetic-campaign-row", templateKey: "rewards-promotion-v1",
      toEmail: p.recipient.email, vars, entityType: "rewards_member", entityId: memberId, attempts: 0 }] });
    sender.update.mockResolvedValue(undefined);
    expect(await (await POST(new Request(`${origin}/api/internal/outbox-dispatch`, { method: "POST" }))).json()).toMatchObject({ sent: 1, requeued: 0 });
    expect(sender.provider).toHaveBeenCalledWith(expect.any(Object), { idempotencyKey: "rewards-campaign-outbox-synthetic-campaign-row" });
    expect(sender.record).toHaveBeenCalledWith(expect.objectContaining({ entityType: "rewards_member", entityId: memberId, status: "sent" }));
  });
  it("override read outage is terminal and never falls back or contacts the provider", async () => {
    const { p, vars } = await senderFixture(); sender.override.mockRejectedValue(new Error("private SQL"));
    expect(await sendByTemplateKey("rewards-promotion-v1", p.recipient.email, vars)).toEqual({ outcome: "refused", code: "campaign_template_unavailable" });
    expect(sender.provider).not.toHaveBeenCalled();
  });
  it("pause introduced after initial render is terminal", async () => {
    const { p, vars } = await senderFixture();
    sender.override.mockResolvedValueOnce(null).mockResolvedValueOnce({ disabled: true });
    expect(await sendByTemplateKey("rewards-promotion-v1", p.recipient.email, vars)).toEqual({ outcome: "refused", code: "campaign_template_paused" });
    expect(sender.provider).not.toHaveBeenCalled();
  });
  it("mismatched signed recipient and altered content cannot reach provider", async () => {
    const { p, vars } = await senderFixture();
    for (const [email, input] of [["other@example.test", vars], [p.recipient.email, { ...vars, draft: { ...draft, heading: "Altered" } }]] as const) {
      expect((await sendByTemplateKey("rewards-promotion-v1", email, input))).toMatchObject({ outcome: "refused" });
    }
    expect(sender.provider).not.toHaveBeenCalled();
  });
  it("send gate disabled during permission read refuses before provider", async () => {
    const { p, vars, check } = await senderFixture();
    check.mockResolvedValueOnce({ allowed: true }).mockImplementationOnce(async () => {
      vi.stubEnv("REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED", "false"); return { allowed: true };
    });
    expect(await sendByTemplateKey("rewards-promotion-v1", p.recipient.email, vars)).toEqual({ outcome: "refused", code: "campaign_disabled" });
    expect(sender.provider).not.toHaveBeenCalled();
  });
});
