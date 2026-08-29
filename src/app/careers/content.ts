// ─────────────────────────────────────────────────────────────────────────────
// Careers page content — EDIT ME.
//
// This is the single place to change everything on /careers: the open roles,
// the values, the benefits, the hiring steps. It is plain typed data with no
// I/O, so it renders statically (great for SEO) and is trivial to hand-edit.
//
// The copy below is real, Accqui-shaped placeholder content — accurate to the
// product (a London-first UK rental-technology company building renter reviews
// and Move-In evidence, carefully and privacy-first) but written to be replaced
// with your actual openings. Swap the roles, keep the shape.
//
// Applying: every role routes to the application wizard at /join/apply. The
// careers page is the shop window; /join/apply is the till. Do not fork a
// second application flow here.
// ─────────────────────────────────────────────────────────────────────────────

/** Where a role sits. Drives the JobPosting employmentType in JSON-LD. */
export type EmploymentType =
  | "FULL_TIME"
  | "PART_TIME"
  | "CONTRACTOR"
  | "INTERN";

export interface Role {
  /** Stable slug — used as the React key and the #anchor. */
  slug: string;
  title: string;
  team: string;
  /** Human location line, e.g. "London / Hybrid". */
  location: string;
  /** True when the role can be done fully remotely (UK). Tunes the JSON-LD. */
  remoteUk: boolean;
  employmentType: EmploymentType;
  /** One-line hook shown in the roles list. */
  summary: string;
  /** ISO date the role was posted — deterministic, so JSON-LD is stable. */
  postedOn: string;
  /** ISO date the posting closes (optional) — becomes JobPosting.validThrough. */
  closesOn?: string;
}

/** Human label for each employment type (UI). */
export const EMPLOYMENT_LABEL: Record<EmploymentType, string> = {
  FULL_TIME: "Full-time",
  PART_TIME: "Part-time",
  CONTRACTOR: "Contract",
  INTERN: "Internship",
};

// ── Open roles ───────────────────────────────────────────────────────────────
// Grouped in the UI by `team`. Order here is the order they render.
export const ROLES: Role[] = [
  {
    slug: "senior-product-engineer",
    title: "Senior Product Engineer",
    team: "Engineering",
    location: "London / Hybrid",
    remoteUk: true,
    employmentType: "FULL_TIME",
    postedOn: "2026-08-01",
    summary:
      "Own features end-to-end across our Next.js + Supabase stack — from the renter-facing capture flow to the evidence pipeline behind it.",
  },
  {
    slug: "product-designer",
    title: "Product Designer",
    team: "Design",
    location: "London / Hybrid",
    remoteUk: true,
    employmentType: "FULL_TIME",
    postedOn: "2026-08-01",
    summary:
      "Shape a calm, trustworthy product for people at a stressful moment — moving home. Design system, flows, and the details that earn trust.",
  },
  {
    slug: "founding-community-lead",
    title: "Founding Community Lead",
    team: "Growth",
    location: "London",
    remoteUk: false,
    employmentType: "FULL_TIME",
    postedOn: "2026-08-01",
    summary:
      "Build the renter community from the ground up in London — events, ambassadors, and the stories that make renting fairer out loud.",
  },
  {
    slug: "operations-associate",
    title: "Operations Associate",
    team: "Operations",
    location: "London / Hybrid",
    remoteUk: true,
    employmentType: "FULL_TIME",
    postedOn: "2026-08-01",
    summary:
      "Keep the engine running — support, trust & safety, and the day-to-day that a careful, renter-first company depends on.",
  },
  {
    slug: "engineering-intern",
    title: "Engineering Intern",
    team: "Engineering",
    location: "London / Hybrid",
    remoteUk: true,
    employmentType: "INTERN",
    postedOn: "2026-08-01",
    summary:
      "A paid internship for someone early in their craft who wants to ship real things renters use, with real mentorship.",
  },
];

// ── Values ───────────────────────────────────────────────────────────────────
export const VALUES: { title: string; body: string }[] = [
  {
    title: "Renters first, always",
    body: "Every decision starts with the person whose home this is. If it's good for the landlord and bad for the renter, it isn't good enough.",
  },
  {
    title: "Slowly and carefully",
    body: "We'd rather build one thing that holds up in a dispute than ten that don't. We listen before we ship, and we ship things we'd stake our name on.",
  },
  {
    title: "Privacy is the product",
    body: "We hold photographs of people's homes. That's a responsibility, not a dataset. We collect less, keep it locked down, and fail closed by default.",
  },
  {
    title: "Honest over impressive",
    body: "No hype, no dark patterns, no overclaiming what our tools can prove. We say what's true, including when it's inconvenient.",
  },
];

// ── Benefits ─────────────────────────────────────────────────────────────────
export const BENEFITS: { title: string; body: string }[] = [
  {
    title: "Meaningful equity",
    body: "Everyone who builds Accqui owns a real piece of it. Early team, founding terms.",
  },
  {
    title: "Flexible & hybrid",
    body: "A London home base with hybrid working. We care what you ship, not when you're at a desk.",
  },
  {
    title: "Proper time off",
    body: "Generous holiday you're actually expected to take, plus the days that matter to you.",
  },
  {
    title: "Learning budget",
    body: "A yearly budget for the books, courses, and conferences that make you better at your craft.",
  },
  {
    title: "Health & wellbeing",
    body: "Private healthcare, cycle-to-work, and a genuine no-hero-hours culture.",
  },
  {
    title: "Best-in-class kit",
    body: "The laptop and setup you need to do your best work, at home and in the studio.",
  },
];

// ── Hiring process ───────────────────────────────────────────────────────────
export const HIRING_STEPS: { title: string; body: string; when: string }[] = [
  {
    title: "Apply in minutes",
    body: "One short application — no cover letter theatre. Tell us what you've built and why Accqui.",
    when: "Day 0",
  },
  {
    title: "Intro conversation",
    body: "A relaxed 30 minutes with someone on the team to swap context, both ways. Ask us anything.",
    when: "Week 1",
  },
  {
    title: "A real piece of work",
    body: "A paid, timeboxed exercise close to the actual job — not a whiteboard riddle. We value your time.",
    when: "Week 1–2",
  },
  {
    title: "Meet the team & offer",
    body: "Meet the people you'd work with, get your questions answered, and — if it's a fit — an offer.",
    when: "Week 2",
  },
];
