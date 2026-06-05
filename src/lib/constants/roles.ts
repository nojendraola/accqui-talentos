// Roles applicants can express interest in.
// Multi-select, up to 3, plus "other" with free text (role_other column).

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
    id: "product-ops",
    label: "Product & Operations",
    roles: [
      { id: "product-ops-intern", label: "Product Operations Intern" },
      { id: "business-strategy-intern", label: "Business Strategy Intern" },
      { id: "operations-intern", label: "Operations Intern" },
    ],
  },
  {
    id: "engineering",
    label: "Engineering",
    roles: [
      { id: "founding-engineer", label: "Founding Engineer" },
      { id: "software-engineering-intern", label: "Software Engineering Intern" },
      { id: "ai-engineer", label: "AI Engineer" },
      { id: "full-stack-engineer", label: "Full Stack Engineer" },
    ],
  },
  {
    id: "design",
    label: "Design",
    roles: [
      { id: "ui-ux-designer", label: "UI/UX Designer" },
      { id: "product-designer", label: "Product Designer" },
      { id: "graphic-designer", label: "Graphic Designer" },
      { id: "carousel-designer", label: "Carousel Designer" },
    ],
  },
  {
    id: "content",
    label: "Content",
    roles: [
      { id: "content-head", label: "Content Head" },
      { id: "content-creator", label: "Content Creator" },
      { id: "script-writer", label: "Script Writer" },
      { id: "social-media-creator", label: "Social Media Creator" },
      { id: "video-creator", label: "Video Creator" },
    ],
  },
  {
    id: "community",
    label: "Community",
    roles: [
      { id: "community-manager", label: "Community Manager" },
      { id: "university-ambassador", label: "University Ambassador" },
    ],
  },
  {
    id: "research",
    label: "Research & Intelligence",
    roles: [
      { id: "research-intern", label: "Research Intern" },
      { id: "research-lead", label: "Research Lead" },
    ],
  },
  {
    id: "partnerships",
    label: "Partnerships",
    roles: [{ id: "partnership-intern", label: "Partnership Intern" }],
  },
  {
    id: "legal",
    label: "Legal",
    roles: [{ id: "legal-policy-intern", label: "Legal & Policy Intern" }],
  },
  {
    id: "other",
    label: "Other",
    roles: [{ id: "other", label: "Other (please specify)" }],
  },
];

export const MAX_ROLE_SELECTIONS = 3;

// Flat lookup for label resolution in admin views, emails, etc.
export const ROLE_LABELS: Record<RoleId, string> = Object.fromEntries(
  ROLE_CATEGORIES.flatMap((c) => c.roles.map((r) => [r.id, r.label])),
);
