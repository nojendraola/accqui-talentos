// Public copy reflects the existing runtime selector; it grants no eligibility.
// Pass the observed boolean explicitly into client-rendered showcase components.
export const CLUB_NOT_OPEN = "New online Club redemption is not open yet.";
export const EXISTING_VOUCHER_TERMS = "Existing issued vouchers keep their original agreed terms.";
export function publicOfferReleaseCopy(enabled: boolean) {
  return enabled ? {
    description: "Join Accqui Rewards free. Verify rent before any offer redemption. Standard offers cost zero points; eligible verified rent earns capped points.",
    introduction: "Free membership. Verified rent is required before any offer redemption. Standard offers cost zero points after verification, with no minimum points balance. Browse local places below, then sign in to check each offer’s availability and terms.",
    accountCheck: "Browsing does not grant redemption access: sign in, verify rent and check the current offer in your Rewards account.",
    listing: "Sign in and verify rent before redeeming. Check the current offer in your Rewards account.",
    share: "Verified rent is required before any offer redemption; standard offers cost zero points after verification.",
    partnerShare: "Verified rent is required before redemption; check current availability in your Rewards account.",
    partnerMetadata: "Sign in and verify rent before redeeming. Check current availability and terms in your Rewards account.",
    close: "Join free, submit eligible rent for automatic verification, then check available offers in your Rewards account. Verified rent is required before any offer redemption; standard offers need zero points, not a minimum balance.",
  } : {
    description: `Join Accqui Rewards free. Browse published partner offers and check available rewards in your account. ${CLUB_NOT_OPEN}`,
    introduction: `Free membership. Submit eligible rent and check available rewards in your account. ${CLUB_NOT_OPEN} ${EXISTING_VOUCHER_TERMS} Browse the published partner details below; their current conditions and availability still apply.`,
    accountCheck: `${CLUB_NOT_OPEN} Browsing does not grant redemption access. ${EXISTING_VOUCHER_TERMS} Check available rewards and their exact conditions in your account.`,
    listing: `${CLUB_NOT_OPEN} ${EXISTING_VOUCHER_TERMS} Check the published conditions and current account availability.`,
    share: `${CLUB_NOT_OPEN} ${EXISTING_VOUCHER_TERMS} Check published conditions and availability.`,
    partnerShare: `${CLUB_NOT_OPEN} ${EXISTING_VOUCHER_TERMS} Check published conditions and availability.`,
    partnerMetadata: `${CLUB_NOT_OPEN} ${EXISTING_VOUCHER_TERMS} Check published conditions and availability.`,
    close: `Join free, submit eligible rent for automatic verification and check the rewards currently available in your account. ${CLUB_NOT_OPEN} ${EXISTING_VOUCHER_TERMS}`,
  };
}
