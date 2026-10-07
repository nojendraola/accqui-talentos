import { describe, expect, it } from "vitest";
import { prepareVerifiedRentNotice, type VerifiedRentNoticeSource } from "@/lib/messaging/rewards-rent-notice-contract";
import { renderRewardsRentNotice } from "@/lib/email/rewards-rent-notice";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const SUBMISSION = "22222222-2222-4222-8222-222222222222";
const ENTRY = "33333333-3333-4333-8333-333333333333";
const FUND = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";

// Synthetic projection of manual-evidence verifyAndAward and the immutable
// migration030 final-decision receipt. No member, provider or database access.
function original(): VerifiedRentNoticeSource {
  return {
    submission: { id: SUBMISSION, memberId: MEMBER, tenancyMonth: "2026-07", status: "verified",
      decisionCode: "automatic_checks_passed", decidedAt: "2026-08-01T12:00:00.000Z",
      processorVersion: "document-ai-v1", earningRuleVersion: 1 },
    finalDecision: { evidenceId: SUBMISSION, memberId: MEMBER, source: "trusted_processor",
      decisionStatus: "verified", processorVersion: "document-ai-v1", finalDecisionAt: "2026-08-01T12:00:00.010Z" },
    ledgerEntry: { id: ENTRY, memberId: MEMBER, sourceRentEvidenceId: SUBMISSION, tenancyMonth: "2026-07",
      eventType: "rent_evidence_earn", state: "confirmed", deltaPoints: 1_234, campaignFundId: FUND,
      policyVersion: "rent-evidence-v1", metadata: { verification: "automatic", processor: "document-ai-v1",
        earningRuleVersion: 1, pointsPerPound: 1, monthlyMaxPoints: 1_500 } },
    earningRule: { version: 1, pointsPerPound: 1, monthlyMaxPoints: 1_500 },
  };
}

describe("verified rent notice original authority contract", () => {
  it("uses the confirmed original ledger award, not a recalculated amount or current balance", () => {
    const result = prepareVerifiedRentNotice(original());
    expect(result.status).toBe("available");
    if (result.status !== "available") throw new Error("Expected synthetic original proof");
    expect(result.envelope.pointsAwarded).toBe(1_234);
    expect(result.envelope).toMatchObject({ memberId: MEMBER, submissionId: SUBMISSION,
      ledgerEntryId: ENTRY, campaignFundId: FUND, tenancyMonth: "2026-07",
      decidedAt: "2026-08-01T12:00:00.000Z", finalDecisionAt: "2026-08-01T12:00:00.010Z" });
    expect(result.envelope.occurrenceKey).toMatch(/^rewards-rent-verified:[0-9a-f]{64}$/u);
  });

  it("does not manufacture notice proof from the existing renter result DTO", () => {
    expect(prepareVerifiedRentNotice({ id: SUBMISSION, tenancyMonth: "2026-07", status: "verified",
      decisionCode: "automatic_checks_passed", pointsAwarded: 1_234, createdAt: "2026-07-31T12:00:00.000Z" }))
      .toEqual({ status: "unavailable" });
  });

  it.each(["processing", "more_information_required", "duplicate", "not_eligible", "technical_failure"])(
    "refuses %s submissions rather than composing an invented verified outcome", status => {
      const input = original(); Object.assign(input.submission, { status });
      expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
    },
  );

  it.each(["pending", "reversed", "rejected", "expired"])("refuses ledger state %s", state => {
    const input = original(); Object.assign(input.ledgerEntry, { state });
    expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
  });

  it.each([
    ["submission", "decidedAt"], ["submission", "earningRuleVersion"],
    ["finalDecision", "source"], ["finalDecision", "finalDecisionAt"],
    ["ledgerEntry", "id"], ["ledgerEntry", "campaignFundId"], ["ledgerEntry", "metadata"],
  ])("requires original %s.%s proof without a legacy/default substitute", (section, field) => {
    const input = original();
    delete (input[section as keyof VerifiedRentNoticeSource] as unknown as Record<string, unknown>)[field];
    expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
  });

  it("requires the original earning-rule row, not only a caller's claimed points", () => {
    const input: Partial<VerifiedRentNoticeSource> = original(); delete input.earningRule;
    expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
    const legacy = original(); Object.assign(legacy.submission, { earningRuleVersion: null });
    expect(prepareVerifiedRentNotice(legacy)).toEqual({ status: "unavailable" });
  });

  it.each([
    ["finalDecision", "evidenceId"], ["finalDecision", "memberId"],
    ["ledgerEntry", "memberId"], ["ledgerEntry", "sourceRentEvidenceId"],
  ])("refuses mismatched ownership/lineage at %s.%s", (section, field) => {
    const input = original(); Object.assign(input[section as "finalDecision" | "ledgerEntry"], { [field]: OTHER });
    expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
  });

  it("refuses a different month, event type, processor, decision, policy or final clock", () => {
    const edits: ((input: VerifiedRentNoticeSource) => void)[] = [
      input => Object.assign(input.ledgerEntry, { tenancyMonth: "2026-08" }),
      input => Object.assign(input.ledgerEntry, { eventType: "rent_earn" }),
      input => Object.assign(input.ledgerEntry, { policyVersion: "other-policy" }),
      input => Object.assign(input.submission, { processorVersion: "browser" }),
      input => Object.assign(input.submission, { decisionCode: "self_declared" }),
      input => Object.assign(input.finalDecision, { source: "editable_lifecycle" }),
      input => Object.assign(input.finalDecision, { decisionStatus: "not_eligible" }),
      input => Object.assign(input.finalDecision, { finalDecisionAt: "2026-08-01T11:59:59.999Z" }),
    ];
    for (const edit of edits) {
      const input = original(); edit(input);
      expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
    }
  });

  it("requires saved rule version/rate/monthly cap to agree with both original rows", () => {
    for (const patch of [{ version: 2 }, { pointsPerPound: 2 }, { monthlyMaxPoints: 1_600 }]) {
      const input = original(); Object.assign(input.earningRule, patch);
      expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
    }
    const excess = original(); excess.ledgerEntry.deltaPoints = 1_501;
    expect(prepareVerifiedRentNotice(excess)).toEqual({ status: "unavailable" });
  });

  it.each([0, -1, 1.5, NaN, Infinity, "1234", null])("refuses a non-original positive whole-point award %s", deltaPoints => {
    const input = original(); Object.assign(input.ledgerEntry, { deltaPoints });
    expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
  });

  it.each(["2026-02-30T12:00:00.000Z", "2026-08-01", "2026-08-01T12:00:00+00:00", "2026-08-01T12:00:00.000Z\n"])(
    "refuses a noncanonical/invalid decision timestamp %s", decidedAt => {
      const input = original(); input.submission.decidedAt = decidedAt;
      expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
    },
  );

  it("rejects private evidence, names/email and unsupported economic/identity assertions", () => {
    for (const patch of [{ email: "synthetic@example.test" }, { name: "Synthetic Person" },
      { naturalPersonVerified: true }, { documentUrl: "https://example.test/private.pdf" },
      { objectName: "rent-evidence/private" }, { address: "Synthetic private address" },
      { lifetimeCap: 1_500 }, { balance: 1_234 }, { amountPence: 123_400 }]) {
      expect(prepareVerifiedRentNotice({ ...original(), ...patch })).toEqual({ status: "unavailable" });
      const input = original(); Object.assign(input.submission, patch);
      expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
    }
    const alias = original();
    Object.assign(alias.submission, { createdAt: alias.submission.decidedAt });
    delete (alias.submission as Partial<VerifiedRentNoticeSource["submission"]>).decidedAt;
    expect(prepareVerifiedRentNotice(alias)).toEqual({ status: "unavailable" });
  });

  it("does not consume inherited/accessor/symbol proof or nonobject input", () => {
    for (const input of [undefined, null, [], true, "verified", Object.create(original()),
      { ...original(), [Symbol("authority")]: true }]) {
      expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" });
    }
    let reads = 0;
    const input = original(); Object.defineProperty(input.submission, "decidedAt", { get: () => { reads++; return "private"; } });
    expect(prepareVerifiedRentNotice(input)).toEqual({ status: "unavailable" }); expect(reads).toBe(0);
  });

  it("binds deterministic occurrences to original decisions, rule snapshot and ledger entry", () => {
    const initial = prepareVerifiedRentNotice(original());
    if (initial.status !== "available") throw new Error("Expected synthetic original proof");
    const reordered = Object.fromEntries(Object.entries(original()).reverse());
    expect(prepareVerifiedRentNotice(reordered)).toEqual(initial);
    const edits: ((input: VerifiedRentNoticeSource) => void)[] = [
      input => { input.ledgerEntry.id = OTHER; },
      input => { input.finalDecision.finalDecisionAt = "2026-08-01T12:00:00.011Z"; },
      input => { input.submission.decidedAt = "2026-08-01T11:59:59.999Z"; },
      input => { input.ledgerEntry.campaignFundId = OTHER; },
      input => { input.ledgerEntry.deltaPoints = 1_233; },
      input => { input.earningRule.version = 2; input.submission.earningRuleVersion = 2; input.ledgerEntry.metadata.earningRuleVersion = 2; },
      input => { input.earningRule.pointsPerPound = 2; input.ledgerEntry.metadata.pointsPerPound = 2; },
      input => { input.earningRule.monthlyMaxPoints = 1_600; input.ledgerEntry.metadata.monthlyMaxPoints = 1_600; },
    ];
    for (const edit of edits) {
      const input = original(); edit(input); const changed = prepareVerifiedRentNotice(input);
      if (changed.status !== "available") throw new Error("Expected a coherent changed synthetic original");
      expect(changed.envelope.occurrenceKey).not.toBe(initial.envelope.occurrenceKey);
    }
    expect(Object.isFrozen(initial) && Object.isFrozen(initial.envelope) && Object.isFrozen(initial.envelope.earningRule)).toBe(true);
  });
});

describe("verified rent notice pure template", () => {
  it("renders the recorded month/award with support and activity, without private provenance or sales copy", () => {
    const input = original(); const result = renderRewardsRentNotice(input);
    if (result.status !== "available") throw new Error("Expected synthetic notice");
    expect(result.rendered.subject).toBe("Your rent submission is verified");
    for (const body of [result.rendered.text, result.rendered.html]) {
      expect(body).toContain("July 2026"); expect(body).toContain("1,234 Accqui Points");
      expect(body).toContain("https://rewards.accqui.com/app/activity"); expect(body).toContain("support@accqui.com");
      expect(body).not.toMatch(/lifetime|unsubscribe|gift card|withdraw|current balance|rent-evidence\/|automatic_checks_passed|document-ai-v1/iu);
      for (const secret of [MEMBER, SUBMISSION, ENTRY, FUND, result.envelope.occurrenceKey,
        input.submission.decidedAt, input.finalDecision.finalDecisionAt]) expect(body).not.toContain(secret);
    }
    input.ledgerEntry.deltaPoints = 1;
    expect(result.envelope.pointsAwarded).toBe(1_234); expect(Object.isFrozen(result.rendered)).toBe(true);
  });

  it("returns unavailable rather than accepting a prepared envelope, arbitrary copy or incomplete proof", () => {
    const prepared = prepareVerifiedRentNotice(original());
    expect(renderRewardsRentNotice(prepared.status === "available" ? prepared.envelope : null)).toEqual({ status: "unavailable" });
    expect(renderRewardsRentNotice({ ...original(), heading: "<script>private</script>" })).toEqual({ status: "unavailable" });
    expect(renderRewardsRentNotice(null)).toEqual({ status: "unavailable" });
  });
});
