import { describe, expect, it } from "vitest";
import { draftFromRules, inputFromDraft, referralEditorReducer, referralRuleInput, referralPreview, type EditorState } from "@/app/admin/rewards/referral-rules/contract";
import { rules, values, ruleInput, pair, preview, requestId } from "./referral-rules-fixture";
const complete = { enabled: true, sourcePoints: 7, referredPoints: 11, monthlyAwardCap: 2, monthlyPointsCap: 22, fundingCeilingPoints: "36", campaignFundId: requestId, reason: ruleInput.reason };
const editor = (): EditorState => ({ rules, draft: { ...draftFromRules(rules), reason: ruleInput.reason }, pair, requestId, revision: 0, locked: false, preview });
describe("referral rule boundary matches immutable backend policy without commercial defaults", () => {
  it("blank draft amounts/caps/fund remain null; no fake zero budget", () => {
    expect(inputFromDraft({ ...draftFromRules(rules), reason: ruleInput.reason })).toEqual(ruleInput);
    expect(Object.entries(draftFromRules(rules)).filter(([key]) => !["enabled", "reason"].includes(key)).every(([, value]) => value === "")).toBe(true);
  });
  it("enabling requires every commercial decision; zero is permitted for one recipient only", () => {
    expect(referralRuleInput.parse(complete)).toEqual(complete);
    for (const key of Object.keys(values).filter(key => key !== "enabled")) expect(referralRuleInput.safeParse({ ...complete, [key]: null }).success).toBe(false);
    expect(referralRuleInput.safeParse({ ...complete, sourcePoints: 0 }).success).toBe(true);
    expect(referralRuleInput.safeParse({ ...complete, sourcePoints: 0, referredPoints: 0 }).success).toBe(false);
  });
  it.each([{ sourcePoints: -1 }, { sourcePoints: 0.5 }, { sourcePoints: "7" }, { sourcePoints: 2147483647, referredPoints: 1 }, { monthlyAwardCap: 0 },
    { monthlyPointsCap: 10 }, { fundingCeilingPoints: "17" }, { fundingCeilingPoints: "036" }, { fundingCeilingPoints: "bad" },
    { fundingCeilingPoints: "9223372036854775808" }, { reason: "x".repeat(501) }, { reason: " padded reason " }, { version: 2 }, { actor: "forged" }])("strict bounds/relations/fields %j", patch => {
    expect(referralRuleInput.safeParse({ ...complete, ...patch }).success).toBe(false);
  });
  it.each([" 7", "7 ", "07", "1e2", "1.5", "-1", "2147483648"])("canonical draft cap %s is validated without coercing blank to zero", value => {
    expect(() => inputFromDraft({ ...draftFromRules(rules), monthlyAwardCap: value, reason: ruleInput.reason })).toThrow();
  });
  it("keeps bigint ceiling precision as a string", () => {
    expect(referralRuleInput.parse({ ...complete, fundingCeilingPoints: "9223372036854775807" }).fundingCeilingPoints).toBe("9223372036854775807");
  });
  it("rejects inconsistent qualifications, expanded/unknown funding and false execution assurances", () => {
    for (const patch of [{ qualification: { ...preview.qualification, qualified: true } }, { qualification: { ...preview.qualification, verifiedRent: true } },
      { funding: { assessment: "observed_capacity", availablePoints: null, remainingCeilingPoints: null } },
      { funding: { ...preview.funding, availablePoints: "bad" } }, { blockingReasons: ["engine_unavailable", "engine_unavailable"] }]) expect(referralPreview.safeParse({ ...preview, ...patch }).success).toBe(false);
  });
});
describe("referral editor invalidation and stable version request", () => {
  it("every draft/pair edit invalidates preview; changed-back values do not resurrect it", () => {
    for (const key of Object.keys(editor().draft) as (keyof EditorState["draft"])[]) {
      const state = editor(), changed = referralEditorReducer(state, { type: "rule", key, value: key === "enabled" ? true : "changed" });
      const reverted = referralEditorReducer(changed, { type: "rule", key, value: state.draft[key] });
      expect(reverted.preview).toBeUndefined(); expect(reverted.requestId).toBe(requestId); expect(reverted.revision).toBe(2);
      expect(referralEditorReducer(reverted, { type: "preview", revision: 0, result: { status: "preview", message: "stale", preview } })).toBe(reverted);
    }
    expect(referralEditorReducer(editor(), { type: "pair", key: "sourceMemberId", value: "changed" }).preview).toBeUndefined();
  });
  it("uncertain write preserves exact input/UUID and freezes edits; saved acknowledgement alone advances intent", () => {
    const state = editor(), uncertain = referralEditorReducer(state, { type: "version", revision: 0, result: { status: "error", locked: true, message: "Unknown" } });
    expect(uncertain.draft).toEqual(state.draft); expect(uncertain.requestId).toBe(requestId); expect(uncertain.preview).toBeUndefined();
    expect(referralEditorReducer(uncertain, { type: "rule", key: "sourcePoints", value: "9" })).toBe(uncertain);
    expect(referralEditorReducer(uncertain, { type: "pair", key: "sourceMemberId", value: "changed" })).toBe(uncertain);
    const saved = referralEditorReducer(uncertain, { type: "version", revision: 0, result: { status: "saved", rules: { ...rules, version: 2 }, nextRequestId: pair.sourceMemberId, message: "No points awarded" } });
    expect(saved.locked).toBe(false); expect(saved.requestId).toBe(pair.sourceMemberId); expect(saved.rules.version).toBe(2); expect(saved.draft.reason).toBe(""); expect(saved.preview).toBeUndefined();
  });
});
