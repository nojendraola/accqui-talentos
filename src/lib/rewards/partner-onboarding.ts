// Presentation only. Never use these labels or links as an authority check.
export function partnerOnboardingStatus(status: string): {
  title: string; detail: string; showLocationsLink: boolean;
} {
  switch (status) {
    case "invited": return {
      title: "Access prepared · not yet accepted",
      detail: "Your Accqui contact will tell you how to accept this access. Signing in alone does not activate it.",
      showLocationsLink: false,
    };
    case "active": return {
      title: "Access active · business check required",
      detail: "Your business dashboard is available. The Rewards service confirms your business membership each time you open it or make a change.",
      showLocationsLink: true,
    };
    case "suspended": return {
      title: "Web access paused",
      detail: "This assignment cannot be used to access business locations. Contact Accqui for a review. Signing in again will not restore access.",
      showLocationsLink: false,
    };
    case "revoked": return {
      title: "Web access removed",
      detail: "This assignment no longer grants access. Any new access requires a separate authorised review; an old invitation cannot restore it.",
      showLocationsLink: false,
    };
    default: return {
      title: "Access status unavailable",
      detail: "We cannot confirm the next step. Refresh or contact Accqui; no access has been assumed.",
      showLocationsLink: false,
    };
  }
}
