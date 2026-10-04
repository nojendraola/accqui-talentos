import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CONSENT_HREFS, policyBindingsFromRegistry } from "../../scripts/gcp/policy-release-preflight.mjs";
import { reconcileCampaignApproval, SOURCE_PATHS } from "../../scripts/gcp/campaign-policy-approval.mjs";
import * as registry from "@/lib/legal/rewards-policies";
import { campaignDraft, renderRewardsPromotion, rewardsPromotionHeaders, rewardsPromotionReviewDigest,
  requireRewardsCampaignConfiguration, REWARDS_PROMOTIONAL_FROM, REWARDS_PROMOTIONAL_REPLY_TO,
} from "@/lib/email/rewards-promotional-template";

const sha = (raw: Uint8Array | string) => createHash("sha256").update(raw).digest("hex");
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const origin = "https://rewards.example.test";
const draft = campaignDraft({ subject: "Synthetic review", heading: '<Synthetic & "heading">', message: "Offline <copy> only." });
// This is serialization of the EXISTING production renderer, not a new renderer,
// manifest generator, review approval, delivery or production capability.
function productionArtifact(value = draft) {
  return bytes({ version: 1, purpose: "promotional_email", from: REWARDS_PROMOTIONAL_FROM,
    replyTo: REWARDS_PROMOTIONAL_REPLY_TO,
    headers: rewardsPromotionHeaders(`${origin}/unsubscribe?token=SIGNED_UNSUBSCRIBE_TOKEN`),
    ...renderRewardsPromotion(value, "{{SIGNED_UNSUBSCRIBE_URL}}", origin) });
}
function fixture() {
  const bindings = policyBindingsFromRegistry(registry);
  const sourceSha256 = Object.fromEntries(SOURCE_PATHS.map(path => [path, sha(`SYNTHETIC:${path}`)]));
  const artifacts = Object.fromEntries(Object.entries(bindings.documents).map(([purpose, metadata]) =>
    [purpose, { status: "approved", version: bindings.version, ...metadata, bytes: Buffer.from(`TEST-ONLY:${purpose}`) }]));
  const manifestBytes = bytes({ schemaVersion: 1, status: "approved", documents:
    Object.fromEntries(Object.entries(artifacts).map(([purpose, { bytes: raw, version, href, title }]) =>
      [purpose, { version, href, title, sha256: sha(raw) }])) });
  const retention = { scheduleRef: "test-schedule", trigger: "record-created", durationDays: 17,
    purposeEndReviewRef: null, erasureRef: "test-erasure", exceptionsRef: "test-exceptions" };
  const supplier = { arrangementReviewRef: "test-arrangement", processingScopeRef: "test-processing", transferReviewRef: "test-transfer" };
  const templateBytes = productionArtifact();
  const decisionBytes = bytes({ schemaVersion: 1, status: "owner-reviewed", scope: "rewards-promotional-email-only",
    ownerReviewRef: "test-owner", authorityEvidenceRef: "test-authority", reviewedAt: "2026-10-03T10:00:00.000Z",
    expiresAt: "2026-10-03T14:00:00.000Z", sourceVersion: bindings.version, sourceSha256,
    manifestSha256: sha(manifestBytes), templateSha256: rewardsPromotionReviewDigest(draft, origin), origin,
    retention: { recipient: retention, consentReceipt: retention, suppression: retention, deliveryLog: retention },
    suppliers: { googleCloud: supplier, resend: supplier }, asset: { path: "public/logo-lockup-ink-on-white.png",
      sha256: sourceSha256["public/logo-lockup-ink-on-white.png"], rightsEvidenceRef: "test-rights",
      scope: "rewards-promotional-email-only", attributionReviewRef: "test-attribution" }, audienceReviewRef: "test-audience" });
  const revocationsBytes = bytes({ schemaVersion: 1, version: "test-head", checkedAt: "2026-10-03T11:00:00.000Z",
    validUntil: "2026-10-03T13:00:00.000Z", revokedDecisionSha256: [] });
  return { context: { bindings, sourceSha256, bundle: { artifactProposals: Object.keys(CONSENT_HREFS).map(purpose =>
    ({ purpose, hash: { draftSha256: sha(`DRAFT:${purpose}`) } })) } },
  input: { decisionBytes, decisionSha256: sha(decisionBytes), revocationsBytes, revocationsSha256: sha(revocationsBytes),
    revocationVersion: "test-head", manifestBytes, manifestSha256: sha(manifestBytes), reviewedPolicies: artifacts,
    actualPolicies: artifacts, reviewedTemplateBytes: templateBytes, actualTemplateBytes: templateBytes } };
}
describe("local approval evidence reuses the production promotional renderer (offline)", () => {
  it("matches the exact existing template digest, escaped copy, official logo and native headers", () => {
    expect(sha(productionArtifact())).toBe(rewardsPromotionReviewDigest(draft, origin));
    expect(productionArtifact().toString()).toContain("&lt;Synthetic &amp; &quot;heading&quot;&gt;");
    const f = fixture();
    const result = reconcileCampaignApproval(f.input, f.context, Date.parse("2026-10-03T12:00:00.000Z"));
    expect(result.localEvidenceMatches).toBe(true);
    expect(result.sendPermitted).toBe(false);
    expect(result.codes).toContain("POLICIES_REQUIRE_REVIEW");
  });
  it("a current production render with changed copy cannot reuse the old review", () => {
    const f = fixture(); f.input.actualTemplateBytes = productionArtifact({ ...draft, message: "Changed synthetic copy." });
    const result = reconcileCampaignApproval(f.input, f.context, Date.parse("2026-10-03T12:00:00.000Z"));
    expect(result.localEvidenceMatches).toBe(false);
    expect(result.codes).toContain("TEMPLATE_DIGEST_MISMATCH");
  });
  it("rejects pinned subjects outside the existing production draft contract", () => {
    for (const subject of [" Synthetic review", "Synthetic review ", "   ",
      "Synthetic\r\nInjected: value", "Synthetic\tvalue", "Synthetic\u0000value", "Synthetic\u007fvalue"]) {
      expect(() => campaignDraft({ ...draft, subject })).toThrow("Rewards campaign delivery is not permitted.");
      const f = fixture();
      const templateBytes = bytes({ ...JSON.parse(productionArtifact().toString("utf8")), subject });
      const decisionBytes = bytes({ ...JSON.parse(f.input.decisionBytes.toString("utf8")),
        templateSha256: sha(templateBytes) });
      Object.assign(f.input, { decisionBytes, decisionSha256: sha(decisionBytes),
        reviewedTemplateBytes: templateBytes, actualTemplateBytes: templateBytes });
      const result = reconcileCampaignApproval(f.input, f.context, Date.parse("2026-10-03T12:00:00.000Z"));
      expect(result.localEvidenceMatches).toBe(false);
      expect(result.codes).toContain("TEMPLATE_BYTES_INVALID");
      expect(result.sendPermitted).toBe(false);
    }
  });
  it("even matching local assertions cannot bypass the real checked-in policy gate", () => {
    expect(registry.REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
    expect(() => requireRewardsCampaignConfiguration({ ACCQUI_PRODUCT_SURFACE: "rewards",
      NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
      REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true",
      REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true" }, true)).toThrow("Rewards campaign delivery is not permitted.");
  });
});
