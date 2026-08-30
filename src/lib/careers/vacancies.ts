import { ROLE_CATEGORIES } from "@/lib/constants/roles";

export interface CareerTeam {
  id: string;
  name: string;
  eyebrow: string;
  mission: string;
  outcomes: readonly string[];
  qualities: readonly string[];
}

export interface CareerVacancy {
  id: string;
  title: string;
  teamId: string;
  team: string;
  engagement: "Internship" | "Core team";
  location: "United Kingdom";
  summary: string;
  outcomes: readonly string[];
  qualities: readonly string[];
}

const TEAM_PROFILES: Record<string, Omit<CareerTeam, "id">> = {
  "product-ops": {
    name: "Product & Operations",
    eyebrow: "Turn ambiguity into momentum",
    mission:
      "Find the smallest useful next step, make the system around it clearer, and keep the team close to what renters actually need.",
    outcomes: [
      "Turn renter and team insight into well-shaped product priorities.",
      "Build operating rhythms that help a small team move without losing care.",
      "Own projects from a rough question through to a measurable result.",
    ],
    qualities: [
      "You make messy problems legible.",
      "You communicate early, clearly, and without theatre.",
      "You care about the detail and the system around it.",
    ],
  },
  engineering: {
    name: "Engineering",
    eyebrow: "Build trustworthy systems",
    mission:
      "Create calm, reliable software for high-stakes renter moments, using automation and AI only where they make the product more useful and accountable.",
    outcomes: [
      "Ship secure, accessible product surfaces across the Accqui platform.",
      "Design systems that preserve user trust as the product and team grow.",
      "Turn uncertain product questions into maintainable technical decisions.",
    ],
    qualities: [
      "You value clear boundaries and boring reliability.",
      "You can move quickly without hiding risk.",
      "You explain technical trade-offs in plain language.",
    ],
  },
  design: {
    name: "Design",
    eyebrow: "Make difficult moments feel clear",
    mission:
      "Shape product and brand experiences that help renters understand what is happening, what matters, and what they can do next.",
    outcomes: [
      "Turn complex renter journeys into focused, accessible interfaces.",
      "Grow a coherent product and brand system across every touchpoint.",
      "Prototype quickly and use real feedback to sharpen the work.",
    ],
    qualities: [
      "You simplify without making the work simplistic.",
      "You care about language as much as layout.",
      "You can defend a decision and change it when evidence improves.",
    ],
  },
  content: {
    name: "Content",
    eyebrow: "Make the useful thing understandable",
    mission:
      "Create honest, memorable work that earns attention without exaggerating what Accqui is or what the product can do.",
    outcomes: [
      "Turn renter problems and product work into clear, useful stories.",
      "Build repeatable formats across social, editorial, and video.",
      "Learn from audience signals while protecting Accqui's voice.",
    ],
    qualities: [
      "You have a sharp instinct for what is true and worth saying.",
      "You can make complex material feel human.",
      "You care about craft, pace, and the final ten per cent.",
    ],
  },
  community: {
    name: "Community",
    eyebrow: "Build with people, not at them",
    mission:
      "Create thoughtful ways for renters, students, and early contributors to shape the work and feel the effect of their participation.",
    outcomes: [
      "Build trusted relationships with renter and student communities.",
      "Turn conversations into insight the team can use responsibly.",
      "Create programmes people are proud to take part in.",
    ],
    qualities: [
      "You listen for what people mean, not only what they say.",
      "You follow through and close loops.",
      "You are comfortable representing a mission in public.",
    ],
  },
  research: {
    name: "Research & Intelligence",
    eyebrow: "Find the signal before the roadmap",
    mission:
      "Help Accqui understand renter experiences, market systems, and emerging patterns without turning incomplete evidence into certainty.",
    outcomes: [
      "Design research that answers real product and strategy questions.",
      "Synthesize qualitative and quantitative signals into useful insight.",
      "Make assumptions, evidence, and uncertainty visible to the team.",
    ],
    qualities: [
      "You are curious without being easily convinced.",
      "You can separate a strong signal from a good story.",
      "You write and present findings with precision.",
    ],
  },
  partnerships: {
    name: "Partnerships",
    eyebrow: "Create useful alliances",
    mission:
      "Find organisations and people who can help Accqui reach renters, learn faster, and deliver more value without compromising the mission.",
    outcomes: [
      "Research and qualify mission-aligned partnership opportunities.",
      "Build clear proposals around shared value and renter outcomes.",
      "Maintain relationships with thoughtful, reliable follow-through.",
    ],
    qualities: [
      "You are commercially aware and mission-literate.",
      "You prepare carefully and follow up well.",
      "You look for durable value, not logo collection.",
    ],
  },
  legal: {
    name: "Legal",
    eyebrow: "Make the rules usable",
    mission:
      "Help the team understand the legal and policy environment around renting, data, and product decisions with care and appropriate uncertainty.",
    outcomes: [
      "Research legal and policy questions relevant to renters and the product.",
      "Translate complex material into structured, usable internal guidance.",
      "Track changes and identify where specialist advice is required.",
    ],
    qualities: [
      "You are precise about what you know and what you do not.",
      "You can make dense material understandable.",
      "You care about both user outcomes and responsible boundaries.",
    ],
  },
};

const ROLE_SUMMARIES: Record<string, string> = {
  "product-ops-intern":
    "Help turn renter insight and early product work into organised experiments, decisions, and follow-through.",
  "business-strategy-intern":
    "Research the choices behind Accqui's growth and help shape clear, evidence-led strategic work.",
  "operations-intern":
    "Make the day-to-day system around a fast-moving team simpler, clearer, and more dependable.",
  "founding-engineer":
    "Set strong technical foundations and ship across the stack as Accqui moves from early product to a platform renters trust.",
  "software-engineering-intern":
    "Build real product work with close support, thoughtful review, and meaningful ownership from the start.",
  "ai-engineer":
    "Design responsible AI-assisted workflows where provenance, evaluation, and human judgement matter as much as model quality.",
  "full-stack-engineer":
    "Own user-facing features end to end, from accessible interfaces to reliable server and data boundaries.",
  "ui-ux-designer":
    "Turn complex renter journeys into interfaces that feel focused, legible, and calm.",
  "product-designer":
    "Shape product direction through research, interaction design, prototyping, and close collaboration with engineering.",
  "graphic-designer":
    "Build a distinctive visual language for a renter-first company across digital, editorial, and campaign work.",
  "carousel-designer":
    "Create sharp, useful social explainers that make complicated renting topics easy to follow and worth saving.",
  "content-head":
    "Build the editorial system, standards, and team that make Accqui useful before anyone touches the product.",
  "content-creator":
    "Turn renter experiences and product thinking into original, honest content across formats.",
  "script-writer":
    "Write clear, human scripts that hold attention without flattening the truth or reaching for hype.",
  "social-media-creator":
    "Develop platform-native ideas that grow a thoughtful audience around renter problems and better tools.",
  "video-creator":
    "Own video from concept to final cut, creating work that feels useful, specific, and recognisably Accqui.",
  "community-manager":
    "Build trusted programmes and conversations that keep renters close to the decisions shaping Accqui.",
  "university-ambassador":
    "Represent Accqui on campus, create useful local activity, and bring student renter experiences back to the team.",
  "research-intern":
    "Support practical research into renter behaviour, housing systems, and the questions behind the roadmap.",
  "research-lead":
    "Build the research discipline that keeps product and strategy grounded in evidence rather than assumption.",
  "partnership-intern":
    "Find and develop mission-aligned relationships that help Accqui learn, reach renters, and create value.",
  "legal-policy-intern":
    "Research housing, consumer, data, and policy questions and turn them into careful, usable guidance.",
};

export const CAREER_TEAMS: readonly CareerTeam[] = ROLE_CATEGORIES.filter(
  (category) => category.id !== "other",
).map((category) => ({
  id: category.id,
  ...TEAM_PROFILES[category.id],
}));

export const CAREER_VACANCIES: readonly CareerVacancy[] = ROLE_CATEGORIES.filter(
  (category) => category.id !== "other",
).flatMap((category) => {
  const team = TEAM_PROFILES[category.id];
  return category.roles.map((role) => ({
    id: role.id,
    title: role.label,
    teamId: category.id,
    team: team.name,
    engagement: role.label.includes("Intern") ? "Internship" : "Core team",
    location: "United Kingdom" as const,
    summary: ROLE_SUMMARIES[role.id],
    outcomes: team.outcomes,
    qualities: team.qualities,
  }));
});

export function findCareerVacancy(id: string): CareerVacancy | undefined {
  return CAREER_VACANCIES.find((vacancy) => vacancy.id === id);
}

export function isCareerVacancyId(id: string): boolean {
  return Boolean(findCareerVacancy(id));
}
