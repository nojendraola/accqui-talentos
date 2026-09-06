// Roles applicants can express interest in.
// Multi-select, up to 3, plus "other" with free text (role_other column).
//
// The catalogue below is the CURRENT set of open roles. Ids are stored in
// `applicants.role_interests` and `ai_reviews.recommended_role`, so an id that
// was ever published must keep resolving to a label — see LEGACY_ROLE_LABELS.

export type RoleId = string;

export interface Role {
  id: RoleId;
  label: string;
}

export interface RoleCategory {
  id: string;
  label: string;
  roles: Role[];
}

export const ROLE_CATEGORIES: RoleCategory[] = [
  {
    id: "engineering",
    label: "Engineering",
    roles: [
      { id: "product-engineer", label: "Product Engineer" },
      { id: "product-engineer-intern", label: "Product Engineer Intern" },
    ],
  },
  {
    id: "growth",
    label: "Social & Growth",
    roles: [
      { id: "social-growth-lead", label: "Social and Growth Lead" },
      { id: "social-growth-intern", label: "Social and Growth Intern" },
    ],
  },
  {
    id: "operations",
    label: "Business Operations",
    roles: [
      { id: "business-operations-lead", label: "Business Operations Lead" },
      { id: "business-operations-intern", label: "Business Operations Intern" },
    ],
  },
  {
    id: "legal",
    label: "Legal",
    roles: [{ id: "legal-team-intern", label: "Legal Team Intern" }],
  },
  {
    id: "partnerships",
    label: "Partnerships",
    roles: [{ id: "partnerships-intern", label: "Partnerships Intern" }],
  },
  {
    id: "other",
    label: "Other",
    roles: [{ id: "other", label: "Other (please specify)" }],
  },
];

export const MAX_ROLE_SELECTIONS = 3;

// Ids that were published previously and may still appear on stored
// applications, drafts, interview bookings and AI reviews. They are no longer
// selectable, but admin views, emails and PDFs must still show a readable name.
export const LEGACY_ROLE_LABELS: Record<RoleId, string> = {
  "product-ops-intern": "Product Operations Intern",
  "business-strategy-intern": "Business Strategy Intern",
  "operations-intern": "Operations Intern",
  "founding-engineer": "Founding Engineer",
  "software-engineering-intern": "Software Engineering Intern",
  "ai-engineer": "AI Engineer",
  "full-stack-engineer": "Full Stack Engineer",
  "ui-ux-designer": "UI/UX Designer",
  "product-designer": "Product Designer",
  "graphic-designer": "Graphic Designer",
  "carousel-designer": "Carousel Designer",
  "content-head": "Content Head",
  "content-creator": "Content Creator",
  "script-writer": "Script Writer",
  "social-media-creator": "Social Media Creator",
  "video-creator": "Video Creator",
  "community-manager": "Community Manager",
  "university-ambassador": "University Ambassador",
  "research-intern": "Research Intern",
  "research-lead": "Research Lead",
  "partnership-intern": "Partnership Intern",
  "legal-policy-intern": "Legal & Policy Intern",
};

// Flat lookup for label resolution in admin views, emails, etc.
// Current roles win over legacy ones if an id is ever reused.
export const ROLE_LABELS: Record<RoleId, string> = {
  ...LEGACY_ROLE_LABELS,
  ...Object.fromEntries(
    ROLE_CATEGORIES.flatMap((c) => c.roles.map((r) => [r.id, r.label])),
  ),
};
