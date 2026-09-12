// Presentation only. Never use these labels or links as an authority check.
export function partnerOnboardingStatus(status: string): {
  title: string; detail: string; showLocationsLink: boolean;
} {
  switch (status) {
    case "invited": return {
      title: "Invitation recorded · activation pending",
      detail: "This assignment is not active. Online acceptance is not available yet. Ask your Accqui contact to review the invitation; signing in does not activate it.",
      showLocationsLink: false,
    };
    case "active": return {
      title: "Web assignment active · business check required",
      detail: "You can request your locations. The Rewards service checks your matching business membership and role each time. This does not enable editing, rewards or payments.",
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
