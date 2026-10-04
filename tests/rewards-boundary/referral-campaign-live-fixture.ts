export const campaignId = "00000000-0000-4000-8000-000000000021";
export const requestId = "00000000-0000-4000-8000-000000000022";
export const environment = { REWARDS_REFERRAL_CAMPAIGNS_ENABLED: "true", REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED: "true", REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true",
  ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform", ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", REWARDS_API_BASE_URL: "https://api.example.test" };
export const campaign = { terms: { campaignId, campaignVersion: 1, ruleVersion: 2, startsAt: "2028-02-28T10:00:00.000Z",
  signupClosesAt: "2028-02-29T10:00:00.000Z", completionClosesAt: "2028-03-02T11:02:03.004Z",
  rules: { enabled: true, sourcePoints: 11, referredPoints: 12, monthlyAwardCap: 2, monthlyPointsCap: 24,
    fundingCeilingPoints: "46", campaignFundId: "00000000-0000-4000-8000-000000000023" } }, enrollmentPaused: false, createdAt: "2028-02-27T10:00:00.000Z" };
export const versionInput = { campaignId, ruleVersion: 2, startsAt: campaign.terms.startsAt, signupClosesAt: campaign.terms.signupClosesAt,
  completionClosesAt: campaign.terms.completionClosesAt, reason: "Synthetic schedule acceptance only" };
export const pauseInput = { campaignId, campaignVersion: 1, reason: "Synthetic pause acceptance only" };
export const progress = { enrollment: { campaignId, campaignVersion: 1, ruleVersion: 2, joinedAt: "2028-02-28T11:00:00.000Z", startsAt: campaign.terms.startsAt,
  signupClosesAt: campaign.terms.signupClosesAt, completionClosesAt: campaign.terms.completionClosesAt, sourcePoints: 11, referredPoints: 12,
  rentVerified: true, businessHonoured: false, status: "completion_grace" as const, awardPermitted: false as const, mode: "progress_only" as const } };
