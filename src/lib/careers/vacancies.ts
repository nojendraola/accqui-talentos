import { ROLE_CATEGORIES } from "@/lib/constants/roles";

// Public careers catalogue.
//
// Every role published here MUST exist in ROLE_CATEGORIES (the application
// flow stores those ids), and every non-"other" role there is published here.
// `tests/unit/careers-vacancies.test.ts` enforces both directions.
//
// Copy rules for this file:
//   - Nothing here states or implies pay, hours or benefits. Those are
//     discussed with a candidate directly, not on the public page.
//   - Every listing is written for the entry-to-junior level it is open at.
//   - Facts a candidate uses to decide (location, level, reporting line,
//     right to work, closing) live in structured fields, not prose.

export type VacancyEngagement = "Core team" | "Internship";

export interface CareerTeam {
  id: string;
  name: string;
  mission: string;
}

export interface CareerVacancy {
  id: string;
  title: string;
  teamId: string;
  team: string;
  engagement: VacancyEngagement;
  /** Number of people we expect to bring on for this listing. */
  openings: number;
  level: string;
  location: string;
  workPattern: string;
  reportsTo: string;
  closing: string;
  /** One-line summary shown on the listing and vacancy hero. */
  summary: string;
  /** "About the role" — purpose and shape of the work. One or two paragraphs. */
  about: readonly string[];
  /** "What you will do" — responsibilities. */
  responsibilities: readonly string[];
  /** "What you will bring" — the requirements we screen against. */
  requirements: readonly string[];
  /** "Nice to have" — signals that help but are not screened against. */
  niceToHave: readonly string[];
  /** "What you will get from it" — non-monetary: ownership, exposure, learning. */
  youWillGet: readonly string[];
  /** What the conversation stage covers for this role specifically. */
  conversation: string;
}

export const LOCATION = "United Kingdom";
export const WORK_PATTERN = "Remote or hybrid";
export const ADJUSTMENTS_EMAIL = "hello@accqui.com";

// Every current role closes at the same moment. The ISO value is the source of
// truth (UK time, BST in September); the labels are derived by hand so the
// page never shows a machine-formatted date, and a test keeps them in step.
export const CLOSING_AT_ISO = "2026-09-30T23:29:00+01:00";
export const CLOSING_LABEL = "Wednesday 30 September 2026 at 23:29";
export const CLOSING_SHORT = "30 September 2026, 23:29";
export const CLOSING_NOTE = "This may be subject to change.";

// Who a candidate can talk to before applying. Named on every listing and in
// every PDF, so keep it here rather than in a page.
export const INFORMAL_CONTACT = {
  name: "Nojendra Ola",
  title: "Founder",
  email: "ola@accqui.com",
} as const;

export function informalContactLine(): string {
  return `For an informal discussion about this role, please contact ${INFORMAL_CONTACT.name}, ${INFORMAL_CONTACT.title}, at ${INFORMAL_CONTACT.email}.`;
}

export function closingLine(): string {
  return `Closing date: ${CLOSING_LABEL} (${CLOSING_NOTE.replace(/\.$/, "").toLowerCase()}).`;
}

const TEAM_PROFILES: Record<string, Omit<CareerTeam, "id">> = {
  engineering: {
    name: "Engineering",
    mission:
      "Build calm, reliable software for high-stakes renter moments, using automation and AI only where they make the product more useful and accountable.",
  },
  growth: {
    name: "Social & Growth",
    mission:
      "Earn attention honestly. Turn what renters go through into content and channels that grow a thoughtful audience without exaggerating what Accqui is.",
  },
  operations: {
    name: "Business Operations",
    mission:
      "Make the company around the product run: clear systems, clean records, dependable follow-through, and the founder's time spent where it matters.",
  },
  legal: {
    name: "Legal",
    mission:
      "Help the team understand the legal and policy environment around renting, data and product decisions, with care and appropriate uncertainty.",
  },
  partnerships: {
    name: "Partnerships",
    mission:
      "Find organisations and people who help Accqui reach renters, learn faster and deliver more value without compromising the mission.",
  },
};

const FOUNDER = "The founder";
const leadOrFounder = (lead: string) =>
  `${lead} (the founder until that role is filled)`;

interface VacancyDraft
  extends Omit<
    CareerVacancy,
    "team" | "location" | "workPattern" | "closing" | "openings" | "level"
  > {
  openings?: number;
  level?: string;
}

const LEVEL_CORE = "Early-career, ready to own an area";
const LEVEL_INTERN = "Entry level, student or recent graduate";

const VACANCY_DRAFTS: readonly VacancyDraft[] = [
  // ── Engineering ───────────────────────────────────────────────────────────
  {
    id: "product-engineer",
    title: "Product Engineer",
    teamId: "engineering",
    engagement: "Core team",
    reportsTo: FOUNDER,
    summary:
      "Own user-facing features end to end across the Accqui platform, from accessible interfaces to the server and data boundaries behind them.",
    about: [
      "Accqui is a TypeScript and Next.js product on Supabase and Postgres, with media processing and AI analysis running on Google Cloud. The renter reviews journey, the Move-In evidence capture flow and the hiring system behind this page are all live and all yours to improve.",
      "You will be the engineer closest to the product. That means shipping features, but also deciding how they should work, reading renter feedback, and keeping the codebase somewhere a second engineer would be glad to join. You work directly with the founder and set the standard the Product Engineer Intern learns from.",
    ],
    responsibilities: [
      "Design, build and ship features across the stack: React and Next.js on the front, server actions and Postgres on the back.",
      "Turn loosely defined product questions into scoped, shippable work, and say clearly when something should not be built yet.",
      "Keep the authorisation, privacy and evidence boundaries intact as the product grows. Every write goes through a server-side authority check, and you will help keep it that way.",
      "Write tests where they earn their place: unit tests for domain logic, integration tests against a real database, Playwright for the journeys that matter.",
      "Review the intern's work thoughtfully and pair when it helps.",
      "Look after production: deploys, monitoring, and the boring reliability work that stops a fast decision becoming somebody else's problem.",
    ],
    requirements: [
      "You have built and shipped web software with TypeScript and React, through personal projects, study, or a previous role.",
      "You are comfortable with relational databases and can reason about a schema, a query and a permission model.",
      "You can explain a technical trade-off in plain language to someone who is not an engineer.",
      "You care about accessibility, performance and security as part of the work, not as a later phase.",
      "You can work with a small amount of direction and a lot of ownership, and you ask early when something is unclear.",
    ],
    niceToHave: [
      "Experience with Next.js App Router, Supabase or Postgres row-level security.",
      "Familiarity with Google Cloud Run, media processing pipelines or LLM APIs.",
      "You have rented in the UK and have opinions about what should be better.",
    ],
    youWillGet: [
      "Real ownership of a live product used by renters, with the founder as your direct counterpart.",
      "Broad experience across front end, back end, data and infrastructure rather than one fenced-off corner.",
      "A visible body of shipped work you can point to.",
    ],
    conversation:
      "A conversation about something you have built, how you made the decisions inside it, and how you would approach one real problem in the Accqui codebase. No whiteboard puzzles.",
  },
  {
    id: "product-engineer-intern",
    title: "Product Engineer Intern",
    teamId: "engineering",
    engagement: "Internship",
    reportsTo: leadOrFounder("The Product Engineer"),
    summary:
      "Build real product work with close support, thoughtful code review and meaningful ownership from the first week.",
    about: [
      "This is a hands-on engineering internship on a live TypeScript, Next.js and Postgres product. You will not be building a sandbox app on the side: the work you ship goes in front of renters.",
      "You will start with well-scoped tickets and pair with the Product Engineer, then take on whole features as your judgement earns it. We would rather you ask a question early than guess quietly.",
    ],
    responsibilities: [
      "Build and ship scoped features and fixes across the front end and server, with review on every change.",
      "Write clear pull requests that explain what changed and why.",
      "Add or update tests alongside the code you touch.",
      "Reproduce and fix bugs reported by renters and the team.",
      "Take part in design discussions and give honest feedback on how things should work.",
    ],
    requirements: [
      "You have written software in JavaScript or TypeScript and can show something you have built, however small.",
      "You understand the basics of how a web app works: requests, components, state, and a database.",
      "You are curious, you read documentation, and you are comfortable being reviewed and reviewing others.",
      "You communicate clearly in writing.",
    ],
    niceToHave: [
      "Any experience with React, Next.js, SQL or Git in a team setting.",
      "A public GitHub, a course project or a hackathon build you are proud of.",
    ],
    youWillGet: [
      "Code review and pairing from an engineer whose job includes helping you get better.",
      "Shipped features on a real product, with your name on the commits.",
      "A clear picture of how a small product company actually builds software.",
    ],
    conversation:
      "A friendly conversation about a project you have built and how you approach a problem you have not seen before. We are looking for curiosity and clear thinking, not trick questions.",
  },

  // ── Social & Growth ───────────────────────────────────────────────────────
  {
    id: "social-growth-lead",
    title: "Social and Growth Lead",
    teamId: "growth",
    engagement: "Core team",
    reportsTo: FOUNDER,
    summary:
      "Own Accqui's social presence and growth channels, and build the system that turns renter problems into content people save, share and act on.",
    about: [
      "Accqui has a real story to tell: renters documenting their homes, reviewing landlords and agents, and getting a fairer footing in a system that has mostly ignored them. Nobody is telling that story consistently yet. This role owns it.",
      "You will set the channel strategy, run the content calendar, make a good share of the content yourself, and lead the Social and Growth Interns. You report directly to the founder and you will see the numbers, good and bad.",
    ],
    responsibilities: [
      "Define and run Accqui's social strategy across the channels where UK renters actually are, starting with Instagram, TikTok and LinkedIn.",
      "Plan, produce and publish content on a consistent cadence: short video, carousels, explainers and written posts.",
      "Build repeatable formats so the team can produce useful content quickly without losing the voice.",
      "Set up simple measurement, review what worked each week, and change the plan when the evidence says to.",
      "Brief, support and review the work of the Social and Growth Interns.",
      "Protect the voice: honest, specific and useful, never hype or fear.",
    ],
    requirements: [
      "You have grown an audience or a channel before, for a brand, a community, a project or yourself, and you can show the work.",
      "You can write a clear hook, a tight caption and a script that respects the viewer's time.",
      "You are comfortable on camera or directing someone who is, and you can edit short video to a publishable standard.",
      "You understand platform mechanics and are honest about what you do not know.",
      "You can plan a month, run a week and adjust a day without losing the thread.",
    ],
    niceToHave: [
      "Experience in consumer, housing, fintech or a mission-led organisation.",
      "Basic design skills in Figma, Canva or CapCut.",
      "You have been a renter in the UK and have stories of your own.",
    ],
    youWillGet: [
      "Ownership of a brand's voice and channels from the beginning, with the founder as your direct counterpart.",
      "A portfolio of work with real audience numbers behind it.",
      "Experience leading a small team.",
    ],
    conversation:
      "A conversation about a channel or audience you have grown, one piece of content you would make for Accqui this week, and how you decide what to make next.",
  },
  {
    id: "social-growth-intern",
    title: "Social and Growth Intern",
    teamId: "growth",
    engagement: "Internship",
    openings: 2,
    reportsTo: leadOrFounder("The Social and Growth Lead"),
    summary:
      "Make platform-native content about renting in the UK and help grow a thoughtful audience around better tools for renters.",
    about: [
      "We are bringing on two interns to work alongside the Social and Growth Lead. You will research, script, shoot, edit and publish content about the problems renters face and what Accqui does about them.",
      "Some weeks you will be behind the camera, some in front of it, and some in a spreadsheet working out why one post travelled and another did not. You will get direct feedback on everything you make.",
    ],
    responsibilities: [
      "Research renter topics and turn them into post ideas, scripts and carousel outlines.",
      "Produce and edit short-form video and static content for Instagram, TikTok and LinkedIn.",
      "Schedule and publish to a calendar, and keep it up to date.",
      "Track basic performance and share what you notice each week.",
      "Engage with comments and community conversations in Accqui's voice.",
    ],
    requirements: [
      "You already make content, for yourself or someone else, and you can show it.",
      "You can write clearly and cut to the point.",
      "You can edit video on a phone or laptop to a publishable standard.",
      "You take feedback well and turn it round quickly.",
    ],
    niceToHave: [
      "A personal account you have grown, whatever the size.",
      "Design basics in Canva, Figma or CapCut.",
      "You have rented in the UK, or are about to.",
    ],
    youWillGet: [
      "Direct coaching from the person running the channels.",
      "Published work with real reach you can put in a portfolio.",
      "A working understanding of how growth is planned, measured and improved.",
    ],
    conversation:
      "A short conversation about content you have made and one idea you would make for Accqui. We care about your judgement and how you think about the viewer.",
  },

  // ── Business Operations ───────────────────────────────────────────────────
  {
    id: "business-operations-lead",
    title: "Business Operations Lead",
    teamId: "operations",
    engagement: "Core team",
    reportsTo: FOUNDER,
    summary:
      "Run the operating system of an early-stage company: priorities, processes, records and follow-through, so the founder's time goes where it matters.",
    about: [
      "Accqui is small, moving quickly, and doing several things at once: product, hiring, research, community and compliance. This role makes sure all of that runs on a system rather than on memory.",
      "You will work directly with the founder, own the company's operating rhythm, and take ownership of whatever is falling between the cracks, from hiring logistics to supplier accounts to a monthly review of what we said we would do. You lead the Business Operations Intern.",
    ],
    responsibilities: [
      "Own the weekly and monthly operating rhythm: priorities, reviews, decisions and who is doing what by when.",
      "Design and run the processes behind hiring, onboarding, tooling and admin, and simplify them when they get in the way.",
      "Keep company records, accounts, subscriptions and documents organised and current.",
      "Turn ambiguous requests from the founder into scoped projects with a clear finish line, and run them to completion.",
      "Prepare short, useful updates and briefs for internal decisions and external conversations.",
      "Support and review the work of the Business Operations Intern.",
    ],
    requirements: [
      "You have organised something real: a society, an event, a project, a team or a small business, and it ran better because of you.",
      "You write clearly and concisely, and you can build a spreadsheet you would trust a decision to.",
      "You are comfortable with ambiguity and good at making messy problems legible.",
      "You close loops. People who work with you do not have to chase.",
      "You are discreet with sensitive information.",
    ],
    niceToHave: [
      "Experience in a startup, an operations or chief-of-staff role, or consulting.",
      "Familiarity with Notion, Google Workspace and lightweight automation tools.",
      "Some exposure to basic finance or compliance admin.",
    ],
    youWillGet: [
      "A view of every part of an early-stage company, and a say in how it runs.",
      "Direct working relationship with the founder.",
      "Experience leading a small team.",
    ],
    conversation:
      "A conversation about something you have organised end to end, how you would untangle one operational mess we describe, and how you keep track of what matters when everything is moving.",
  },
  {
    id: "business-operations-intern",
    title: "Business Operations Intern",
    teamId: "operations",
    engagement: "Internship",
    reportsTo: leadOrFounder("The Business Operations Lead"),
    summary:
      "Make the day-to-day system around a fast-moving team simpler, clearer and more dependable.",
    about: [
      "You will support the Business Operations Lead in keeping the company running: documenting how things work, tidying the tools we use, preparing briefs, and taking ownership of small projects from start to finish.",
      "It is a good fit if you like making things organised and want to see how an early-stage company actually operates from the inside.",
    ],
    responsibilities: [
      "Maintain records, trackers and documentation so the team can find what it needs.",
      "Research suppliers, tools and options, and summarise them into a clear recommendation.",
      "Help run hiring and onboarding logistics.",
      "Prepare short briefs and meeting notes with clear actions.",
      "Own small projects end to end and report on them plainly.",
    ],
    requirements: [
      "You are organised, reliable and detail-oriented.",
      "You write clearly and can summarise a long thing into a short one.",
      "You are comfortable with spreadsheets and shared documents.",
      "You handle confidential information with care.",
    ],
    niceToHave: [
      "Experience with Notion, Google Workspace or a similar toolset.",
      "You have run something for a society, club or event.",
    ],
    youWillGet: [
      "A grounding in how an early-stage company is run, from someone doing it.",
      "Real projects you owned and finished.",
      "A clear picture of what an operations career looks like.",
    ],
    conversation:
      "A friendly conversation about how you keep things organised, something you have run or improved, and how you would approach a task you have never done before.",
  },

  // ── Legal ─────────────────────────────────────────────────────────────────
  {
    id: "legal-team-intern",
    title: "Legal Team Intern",
    teamId: "legal",
    engagement: "Internship",
    reportsTo: FOUNDER,
    summary:
      "Research housing, consumer, data and policy questions and turn them into careful, usable guidance for the team.",
    about: [
      "Accqui touches several areas of law at once: private renting in England, consumer and review content, data protection, and the policy environment shaping all of them. The team needs those areas understood clearly and kept current.",
      "This internship is research and writing, not legal advice. You will produce structured internal guidance, track changes that matter, and flag where specialist advice is required. You work directly with the founder.",
    ],
    responsibilities: [
      "Research legal and policy questions relevant to renters and the product, using primary sources.",
      "Write structured, plain-English internal notes that say what is known, what is uncertain and what it means for us.",
      "Track legislation, regulation and guidance affecting private renting in England and data protection in the UK.",
      "Help maintain the templates, policies and public notices the product relies on.",
      "Identify where specialist external advice is needed and prepare the brief for it.",
    ],
    requirements: [
      "You are studying or have recently completed a law degree, a conversion course, or a closely related discipline.",
      "You can read primary legal sources and explain them accurately to non-lawyers.",
      "You are precise about what you know and what you do not.",
      "You write clearly and structure documents well.",
    ],
    niceToHave: [
      "Interest or coursework in housing, consumer, data protection or public law.",
      "Experience with a law clinic, advice service, campaign or student legal project.",
      "Familiarity with the Renters' Rights framework and deposit protection rules.",
    ],
    youWillGet: [
      "Practical exposure to the legal questions a real product faces every week.",
      "A body of written work with your reasoning in it.",
      "Direct working relationship with the founder.",
    ],
    conversation:
      "A conversation about a legal question you found interesting, how you would research one we give you, and how you decide what to say when the answer is uncertain.",
  },

  // ── Partnerships ──────────────────────────────────────────────────────────
  {
    id: "partnerships-intern",
    title: "Partnerships Intern",
    teamId: "partnerships",
    engagement: "Internship",
    reportsTo: FOUNDER,
    summary:
      "Find and develop mission-aligned relationships that help Accqui learn faster, reach renters and create real value.",
    about: [
      "The organisations that already stand next to renters, from student unions and advice services to campaigns, letting professionals who want to do better, and local media, can help Accqui reach the people it is built for. This internship finds them, qualifies them and starts the conversation.",
      "You will research, build a pipeline, write outreach that people actually reply to, and support the founder in the conversations that follow.",
    ],
    responsibilities: [
      "Research and map organisations aligned with Accqui's mission, and qualify which are worth pursuing and why.",
      "Build and maintain a clear partnerships pipeline with next steps and owners.",
      "Write concise, personalised outreach and proposals around shared value.",
      "Prepare briefs before meetings and clear follow-ups after them.",
      "Track what is working and suggest where to focus next.",
    ],
    requirements: [
      "You research thoroughly and can tell a useful lead from a logo.",
      "You write persuasively and concisely, and you are comfortable reaching out to people you have not met.",
      "You are organised and you follow up.",
      "You are commercially aware and genuinely interested in the renting problem.",
    ],
    niceToHave: [
      "Experience in sales, business development, fundraising, or running a society or campaign.",
      "Familiarity with a CRM or pipeline tool.",
      "Existing links into student, housing or community organisations.",
    ],
    youWillGet: [
      "Relationships you built from scratch, with the outcomes attached to your name.",
      "Direct exposure to how a founder thinks about partnerships and growth.",
      "Practical experience in outreach, qualification and proposal writing.",
    ],
    conversation:
      "A conversation about an organisation you would approach first for Accqui and why, an outreach message you would send them, and how you prioritise when there are more leads than hours.",
  },
];

export const CAREER_TEAMS: readonly CareerTeam[] = ROLE_CATEGORIES.filter(
  (category) => category.id !== "other",
).map((category) => ({
  id: category.id,
  ...TEAM_PROFILES[category.id],
}));

export const CAREER_VACANCIES: readonly CareerVacancy[] = VACANCY_DRAFTS.map(
  (draft) => ({
    ...draft,
    team: TEAM_PROFILES[draft.teamId].name,
    openings: draft.openings ?? 1,
    level:
      draft.level ??
      (draft.engagement === "Internship" ? LEVEL_INTERN : LEVEL_CORE),
    location: LOCATION,
    workPattern: WORK_PATTERN,
    closing: CLOSING_LABEL,
  }),
);

export const TOTAL_OPENINGS = CAREER_VACANCIES.reduce(
  (sum, vacancy) => sum + vacancy.openings,
  0,
);

export function findCareerVacancy(id: string): CareerVacancy | undefined {
  return CAREER_VACANCIES.find((vacancy) => vacancy.id === id);
}

export function isCareerVacancyId(id: string): boolean {
  return Boolean(findCareerVacancy(id));
}
