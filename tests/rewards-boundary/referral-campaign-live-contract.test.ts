import { describe, expect, it } from "vitest";
import { campaignUtc, referralCampaign, referralCampaignList, referralCampaignPauseInput, referralCampaignProgress, referralCampaignVersionInput } from "@/lib/rewards/referral-campaign-contract";
import { campaign, pauseInput, progress, versionInput } from "./referral-campaign-live-fixture";
describe("durable referral campaign boundary codecs, no database evidence", () => {
  it("accepts only saved schedule, pinned enabled rules, pause and member projection", () => {
    expect(referralCampaign.parse(campaign)).toEqual(campaign); expect(referralCampaignVersionInput.parse(versionInput)).toEqual(versionInput);
    expect(referralCampaignPauseInput.parse(pauseInput)).toEqual(pauseInput); expect(referralCampaignProgress.parse(progress)).toEqual(progress);
    expect(referralCampaignProgress.parse({ enrollment: null })).toEqual({ enrollment: null });
    expect(campaignUtc(campaign.terms.completionClosesAt)).toBe("2028-03-02 11:02:03.004 UTC");
  });
  it.each([{ ruleVersion: "2" }, { actor: "forged" }, { sourcePoints: 900 }, { reason: "short" }, { reason: "unsafe <reason>" }, { reason: " two spaces " },
    { completionClosesAt: "2028-03-02T11:02:03Z" }, { signupClosesAt: "2028-02-30T10:00:00.000Z" }, { startsAt: "0000-02-28T10:00:00.000Z" },
    { completionClosesAt: campaign.terms.signupClosesAt }, { startsAt: campaign.terms.signupClosesAt }])("rejects forged/ambiguous schedule %j", patch => {
    expect(referralCampaignVersionInput.safeParse({ ...versionInput, ...patch }).success).toBe(false);
  });
  it.each([{ enabled: false }, { sourcePoints: null }, { fundingCeilingPoints: "01" }, { monthlyPointsCap: 2 }, { email: "private@example.test" },
    { campaignFundId: "not a UUID" }])("reuses existing strict rule validation %j", patch => {
    expect(referralCampaign.safeParse({ ...campaign, terms: { ...campaign.terms, rules: { ...campaign.terms.rules, ...patch } } }).success).toBe(false);
  });
  it("rejects duplicate versions and unbounded lists", () => {
    expect(referralCampaignList.safeParse({ campaigns: [campaign, campaign] }).success).toBe(false);
    expect(referralCampaignList.safeParse({ campaigns: Array.from({ length: 201 }, (_, i) => ({ ...campaign, terms: { ...campaign.terms, campaignVersion: i + 1 } })) }).success).toBe(false);
  });
  it.each([101, 200])("accepts all %i saved versions within the API bound", length => {
    const campaigns = Array.from({ length }, (_, i) => ({ ...campaign, terms: { ...campaign.terms, campaignVersion: i + 1 } }));
    expect(referralCampaignList.parse({ campaigns })).toEqual({ campaigns });
  });
  it.each([{ email: "private@example.test" }, { sourceMemberId: "forged" }, { awardPermitted: true }, { mode: "awarded" }, { status: "qualified" },
    { joinedAt: campaign.terms.signupClosesAt }, { joinedAt: "2028-02-27T10:00:00.000Z" }, { completionClosesAt: campaign.terms.signupClosesAt }])("rejects hostile member projection %j", patch => {
    expect(referralCampaignProgress.safeParse({ enrollment: { ...progress.enrollment, ...patch } }).success).toBe(false);
  });
  it("qualified means both steps, never permission to award", () => {
    expect(referralCampaignProgress.safeParse({ enrollment: { ...progress.enrollment, status: "qualified", businessHonoured: true } }).success).toBe(true);
    expect(referralCampaignProgress.safeParse({ enrollment: { ...progress.enrollment, businessHonoured: true } }).success).toBe(false);
  });
});
