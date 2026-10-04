import { describe, expect, it, vi } from "vitest";
import { createMarketingDispatchCheck } from "@/lib/messaging/marketing-dispatch";
import { createMarketingUnsubscribeUrl } from "@/lib/messaging/marketing-unsubscribe";
import type { ClaimedOutboxRow } from "@/lib/messaging/contract";

const env = { ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", REWARDS_MARKETING_ENABLED: "true",
  REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: "https://rewards.example.test", REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 31).toString("base64url") };
const documentSet = "d".repeat(64);
function fixture() {
  const row: ClaimedOutboxRow = { id: "synthetic-outbox", templateKey: "heard-edition", toEmail: "synthetic@example.test",
    vars: { unsubscribeUrl: createMarketingUnsubscribeUrl("synthetic@example.test", env) }, entityType: "rewards_member", entityId: "0f33cb08-11f7-4c2a-af2d-ebd9aee35f6d", attempts: 0 };
  const suppression = { marketingSuppressionStatus: vi.fn(async () => ({ contractVersion: 1 as const, suppressed: false })), suppressMarketingEmail: vi.fn(async () => {}) };
  const permission = vi.fn(async () => ({ memberId: row.entityId!, recipient: row.toEmail, purpose: "promotional_email" as const, documentSet, currentApprovedGrant: true }));
  const dependencies = { environment: () => env, reviewed: () => true, documentSet: () => documentSet, gcpStore: () => true, suppression: () => suppression, permission };
  return { row, suppression, permission, dependencies, check: createMarketingDispatchCheck(dependencies) };
}
describe("marketing dispatch checks (mocked bridges, not hosted consent proof)", () => {
  it("requires current permission and suppression on every dispatch, including retries", async () => {
    const f = fixture();
    expect(await f.check(f.row)).toEqual({ allowed: true });
    f.permission.mockResolvedValue({ memberId: f.row.entityId!, recipient: f.row.toEmail, purpose: "promotional_email", documentSet, currentApprovedGrant: false });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_not_granted" });
    expect(f.permission).toHaveBeenCalledTimes(2);
    expect(f.suppression.marketingSuppressionStatus).toHaveBeenCalledTimes(3);
  });
  it("rechecks opt-out after awaited authorization and refuses a new suppression", async () => {
    const f = fixture();
    f.permission.mockImplementation(async () => {
      f.suppression.marketingSuppressionStatus.mockResolvedValue({ contractVersion: 1, suppressed: true });
      return { memberId: f.row.entityId!, recipient: f.row.toEmail, purpose: "promotional_email", documentSet, currentApprovedGrant: true };
    });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_suppressed" });
  });
  it.each([undefined, "false", "TRUE", "1"])("is disabled for flag %s without authority reads", async (flag) => {
    const f = fixture();
    const check = createMarketingDispatchCheck({ ...f.dependencies, environment: () => ({ ...env, REWARDS_MARKETING_ENABLED: flag }) });
    expect(await check(f.row)).toEqual({ allowed: false, code: "marketing_disabled" });
    expect(f.permission).not.toHaveBeenCalled(); expect(f.suppression.marketingSuppressionStatus).not.toHaveBeenCalled();
  });
  it("review-labelled policies and absent runtime permission bridge refuse even with exact true", async () => {
    const f = fixture();
    expect(await createMarketingDispatchCheck({ ...f.dependencies, reviewed: () => false })(f.row)).toEqual({ allowed: false, code: "marketing_disabled" });
    expect(await createMarketingDispatchCheck({ ...f.dependencies, permission: undefined })(f.row)).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
  });
  it.each([undefined, "", "D".repeat(64), "not-a-reviewed-digest"])("refuses absent/malformed reviewed document set %s before authority reads", async (value) => {
    const f = fixture();
    expect(await createMarketingDispatchCheck({ ...f.dependencies, documentSet: () => value })(f.row)).toEqual({ allowed: false, code: "marketing_documents_unavailable" });
    expect(f.permission).not.toHaveBeenCalled(); expect(f.suppression.marketingSuppressionStatus).not.toHaveBeenCalled();
  });
  it("requires exact reviewed boolean and a matching current document set, never queued document vars", async () => {
    const f = fixture();
    expect(await createMarketingDispatchCheck({ ...f.dependencies, reviewed: () => "true" as unknown as boolean })(f.row)).toEqual({ allowed: false, code: "marketing_disabled" });
    expect(await createMarketingDispatchCheck({ ...f.dependencies, reviewed: () => { throw new Error("private review detail"); } })(f.row)).toEqual({ allowed: false, code: "marketing_disabled" });
    f.permission.mockResolvedValue({ memberId: f.row.entityId!, recipient: f.row.toEmail, purpose: "promotional_email", documentSet: "e".repeat(64), currentApprovedGrant: true });
    expect(await f.check({ ...f.row, vars: { ...(f.row.vars as object), documentSet: "e".repeat(64), reviewed: true } })).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
    expect(f.permission).toHaveBeenCalledWith({ recipient: f.row.toEmail, entityType: "rewards_member", entityId: f.row.entityId, documentSet });
  });
  it.each([
    { purpose: "terms_acceptance" }, { currentApprovedGrant: "true" }, { documentSet: undefined }, { memberId: undefined },
    { recipient: "SYNTHETIC@example.test" }, { recipient: "synthetic@example.test\r\nBcc:other@example.test" },
  ])("refuses malformed/nonmatching permission projection %j", async (changed) => {
    const f = fixture();
    f.permission.mockResolvedValue({ memberId: f.row.entityId!, recipient: f.row.toEmail, purpose: "promotional_email", documentSet, currentApprovedGrant: true, ...changed } as never);
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
  });
  it("denies suppressed and unknown suppression without checking grants", async () => {
    const f = fixture();
    f.suppression.marketingSuppressionStatus.mockResolvedValue({ contractVersion: 1, suppressed: true });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_suppressed" });
    f.suppression.marketingSuppressionStatus.mockRejectedValue(new Error("secret raw SQL"));
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_suppression_unavailable" });
    expect(f.permission).not.toHaveBeenCalled();
  });
  it("refuses wrong recipient/purpose and outages without raw errors", async () => {
    const f = fixture();
    f.permission.mockResolvedValue({ memberId: f.row.entityId!, recipient: "other@example.test", purpose: "promotional_email", documentSet, currentApprovedGrant: true });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
    f.permission.mockResolvedValue({ memberId: "other-member", recipient: f.row.toEmail, purpose: "promotional_email", documentSet, currentApprovedGrant: true });
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
    f.permission.mockRejectedValue(new Error("secret recipient and token"));
    expect(await f.check(f.row)).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
  });
  it("requires trusted member-scoped outbox attribution, not caller vars/email-only linking", async () => {
    const f = fixture();
    expect(await f.check({ ...f.row, entityType: "profile" })).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
    expect(await f.check({ ...f.row, entityId: null, vars: { ...(f.row.vars as object), memberId: f.row.entityId, consent: true } })).toEqual({ allowed: false, code: "marketing_consent_unavailable" });
    expect(f.permission).not.toHaveBeenCalled();
  });
  it("refuses missing/cross-recipient unsubscribe, unknown template and wrong store", async () => {
    const f = fixture();
    expect(await f.check({ ...f.row, vars: {} })).toEqual({ allowed: false, code: "marketing_unsubscribe_unavailable" });
    expect(await f.check({ ...f.row, toEmail: "other@example.test" })).toEqual({ allowed: false, code: "marketing_unsubscribe_unavailable" });
    expect(await f.check({ ...f.row, templateKey: "future-promotion" })).toEqual({ allowed: false, code: "marketing_template_unreviewed" });
    expect(await createMarketingDispatchCheck({ ...f.dependencies, gcpStore: () => false })(f.row)).toEqual({ allowed: false, code: "marketing_configuration_unavailable" });
  });
  it("essential mail never calls consent/suppression or depends on marketing flag/review", async () => {
    const f = fixture(); const check = createMarketingDispatchCheck({ ...f.dependencies, reviewed: () => false });
    for (const templateKey of ["events-tickets", "verify-email", "password-reset", "offer-vouchers"]) {
      expect(await check({ ...f.row, templateKey, vars: {} })).toEqual({ allowed: true });
    }
    expect(f.permission).not.toHaveBeenCalled(); expect(f.suppression.marketingSuppressionStatus).not.toHaveBeenCalled();
  });
  it("Careers/main keep their legacy dispatch independently; mismatched Rewards refuses", async () => {
    const f = fixture();
    for (const surface of ["careers", "main"]) {
      expect(await createMarketingDispatchCheck({ ...f.dependencies, environment: () => ({ ACCQUI_PRODUCT_SURFACE: surface }) })(f.row)).toEqual({ allowed: true });
    }
    expect(await createMarketingDispatchCheck({ ...f.dependencies, environment: () => ({ ACCQUI_PRODUCT_SURFACE: "rewards" }) })(f.row)).toEqual({ allowed: false, code: "marketing_configuration_unavailable" });
    expect(f.permission).not.toHaveBeenCalled();
  });
});
