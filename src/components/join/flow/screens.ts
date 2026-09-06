// The screen registry — the single source of truth for the one-question-
// per-screen /join/apply flow (the aiApply-style rebuild, accqui-themed).
//
// Each screen is a declarative config object. A single <FlowEngine> renders
// them one at a time, deriving the visible sequence by filtering out screens
// whose showIf() predicate fails. Answers persist to the SAME stores as
// before (applicants columns for basics, candidate_answers for the rest) —
// this changes presentation, not storage.
//
// Why a flat registry beats sub-paginating the old Step components:
//   - Answers are already a flat key/value map decoupled from layout, so a
//     flat screen list needs ZERO data migration.
//   - One engine owns nav, progress, animation, validation + auto-advance.
//   - Conditional follow-ups (showIf) replace the old AnimatePresence reveals.

import type { AnswerMap } from "@/components/join/types";
import { readArray } from "@/components/join/types";

export type ScreenKind =
  | "text"
  | "date"
  | "select"
  | "textarea"
  | "voice"
  | "email-otp"
  | "name"
  | "phone"
  | "yesno"
  | "single"
  | "multi"
  | "roles"
  | "location"
  | "links"
  | "file"
  | "video"
  | "consents"
  | "gdpr"
  | "group"
  | "interstitial"
  | "submit";

export interface ScreenOption {
  id: string;
  label: string;
  /** Optional sublabel / description shown under the label on the card. */
  sublabel?: string;
  /** Optional emoji / icon shown to the left. */
  icon?: string;
}

export interface ScreenConfig {
  /** Stable string id — the engine's source of truth (not the legacy 1–6 step). */
  id: string;
  kind: ScreenKind;
  /** Chapter label, drives the progress caption (e.g. "Your story"). */
  chapter: string;
  /** 1–6: only used to populate candidate_answers.step for analytics parity. */
  legacyStep: number;
  /** Answer-map / column key. Omitted for interstitial / submit / file / video. */
  questionKey?: string;
  /** Big H2 question / heading. */
  heading: string;
  /** Sub-line under the heading. */
  helper?: string;
  placeholder?: string;
  /** For single / multi / roles / yesno screens. */
  options?: ScreenOption[];
  /** Max selectable (multi / roles). */
  max?: number;
  /** false (default) ⇒ required. */
  optional?: boolean;
  /** Auto-advance after selection (single / yesno only — see FlowEngine). */
  autoAdvance?: boolean;
  /** Mount VoiceAnswerInput instead of a plain textarea. */
  voice?: boolean;
  /** File screens: which upload bucket kind. */
  uploadKind?: "cv" | "portfolio";
  /** Skip this screen unless the predicate over the live answer map holds. */
  showIf?: (a: AnswerMap) => boolean;
  /** Returns an error string (blocks advance) or null. Defaults from `optional`. */
  validate?: (a: AnswerMap) => string | null;
  /** Interstitial-only encouragement copy. */
  interstitial?: { eyebrow: string; body: string; emoji: string };
  /** group-only: the sub-fields rendered together on one card. Each field is a
   *  normal ScreenConfig (its own questionKey / legacyStep / validate / kind),
   *  so it writes to the EXACT same store as it would as a standalone screen —
   *  grouping is pure layout, no data path changes. A field's `heading` is shown
   *  as its sub-question; set it to "" for fields whose renderer already draws
   *  its own label (phone / location / links / university). Fields inside a group
   *  must NOT set autoAdvance (that would advance the whole flow). Visibility
   *  works at two levels: the GROUP may have its own showIf to gate the whole
   *  card, AND a sub-field MAY have a PER-FIELD showIf for an inline conditional
   *  reveal (e.g. about_startup_detail when about_startup==='yes'). GroupInput
   *  filters visible sub-fields by their showIf against the merged map, and
   *  screenError skips a hidden sub-field's validate — so a hidden inline
   *  follow-up never blocks Continue. */
  fields?: ScreenConfig[];
}

// ── Validation helpers ──────────────────────────────────────────────────
const nonEmpty = (key: string, msg: string) => (a: AnswerMap): string | null =>
  (a[key] ?? "").trim().length > 0 ? null : msg;

const nonEmptyArray = (key: string, msg: string) => (a: AnswerMap): string | null =>
  readArray(a[key]).length > 0 ? null : msg;

// ── Option sets ─────────────────────────────────────────────────────────
// Section 1 dropdowns — the option id IS the label, so the stored
// candidate_answers value reads naturally in admin.
const YEAR_OF_STUDY_OPTIONS: ScreenOption[] = [
  "Year 1",
  "Year 2",
  "Year 3",
  "Year 4",
  "Master's",
  "PhD",
  "Graduated",
  "Other",
].map((s) => ({ id: s, label: s }));

const INTERNSHIP_DURATION_OPTIONS: ScreenOption[] = [
  "1 to 3 months",
  "3 to 6 months",
  "6 to 12 months",
  "Flexible",
].map((s) => ({ id: s, label: s }));

// ── The sequence ──────────────────────────────────────────────────────────

export const SCREENS: ScreenConfig[] = [
  // ════════ CHAPTER A — Basics (applicants columns via saveDraft) ════════
  // The opening card collects name + email together: EmailOtpInput renders the
  // name field above the email, and the engine's email-otp gate also requires a
  // name before it will advance (see validateCurrent in FlowEngine).
  {
    id: "email",
    kind: "email-otp",
    chapter: "The basics",
    legacyStep: 1,
    questionKey: "email",
    heading: "First things first.",
    helper:
      "Your name and email — we'll send a 6-digit code to verify it's really you.",
    placeholder: "you@example.com",
    // Name + OTP validation handled by the engine (validateCurrent / emailVerified).
  },
  // ════════ SECTION 1 — About you (basics, one card) ════════
  {
    id: "about-you",
    kind: "group",
    chapter: "Basic information",
    legacyStep: 1,
    heading: "A bit about you",
    helper:
      "Country first, then the rest. Your phone is only used if we invite you to interview, never for marketing.",
    fields: [
      {
        id: "location",
        kind: "location",
        chapter: "Basic information",
        legacyStep: 1,
        heading: "",
        validate: (a) =>
          (a.country ?? "").trim().length > 0
            ? null
            : "Tell us where you're based, at least the country.",
      },
      {
        id: "university",
        kind: "text",
        chapter: "Basic information",
        legacyStep: 1,
        questionKey: "university",
        heading: "",
        placeholder: "e.g. University of Leeds, IIT Bombay, NYU…",
        validate: nonEmpty("university", "Where did you study? Any name works."),
      },
      {
        id: "course",
        kind: "text",
        chapter: "Basic information",
        legacyStep: 1,
        questionKey: "course",
        heading: "Course / field of study",
        placeholder: "e.g. Computer Science, Law, Marketing",
        validate: nonEmpty("course", "What are you studying?"),
      },
      {
        id: "year_of_study",
        kind: "select",
        chapter: "Basic information",
        legacyStep: 1,
        questionKey: "year_of_study",
        heading: "Current year of study",
        options: YEAR_OF_STUDY_OPTIONS,
        validate: nonEmpty("year_of_study", "Pick your current year of study."),
      },
      {
        id: "phone",
        kind: "phone",
        chapter: "Basic information",
        legacyStep: 1,
        heading: "",
        placeholder: "+44 7700 900123",
        validate: (a) => {
          const raw = (a.phone ?? "").trim();
          if (!raw) return "We need a phone number to reach you if we invite you to interview.";
          // Strip spaces/()-./ then require an optional leading + and 7–15 digits
          // (E.164) — lenient enough for any UK or international number, strict
          // enough to reject junk.
          const digits = raw.replace(/[\s().\-/]/g, "");
          return /^\+?\d{7,15}$/.test(digits)
            ? null
            : "That doesn't look like a phone number. Include the full number, e.g. +44 7700 900123.";
        },
      },
      {
        id: "available_start_date",
        kind: "date",
        chapter: "Basic information",
        legacyStep: 1,
        questionKey: "available_start_date",
        heading: "Available start date",
        validate: nonEmpty("available_start_date", "When could you start?"),
      },
      {
        id: "internship_duration",
        kind: "select",
        chapter: "Basic information",
        legacyStep: 1,
        questionKey: "internship_duration",
        heading: "Internship duration",
        options: INTERNSHIP_DURATION_OPTIONS,
        validate: nonEmpty("internship_duration", "Pick a duration."),
      },
      {
        id: "links",
        kind: "links",
        chapter: "Basic information",
        legacyStep: 1,
        heading: "Anywhere we can see more of you? (all optional)",
        optional: true,
      },
    ],
  },
  // ════════ SECTION 2 — What pulls you in? ════════
  {
    id: "roles",
    kind: "roles",
    chapter: "What pulls you in",
    legacyStep: 1,
    questionKey: "role_interests",
    heading: "What kind of work pulls you in?",
    helper: "Pick up to three. There's an “other” if none quite fit.",
    max: 3,
    validate: nonEmptyArray(
      "role_interests",
      "Pick at least one role, up to three.",
    ),
  },

  // ════════ SECTION 6 — Role-specific (candidate_answers, step 6) ════════
  // Each block renders ONLY when a matching role id is in role_interests
  // (folded into the merged map by FlowEngine). At most 3 blocks ever show; an
  // "other"-only applicant sees none and goes straight to the final question.
  {
    id: "role-engineering",
    kind: "group",
    chapter: "Role questions",
    legacyStep: 6,
    heading: "A few engineering questions",
    showIf: (a) =>
      readArray(a.role_interests).some((r) =>
        [
          "product-engineer",
          "product-engineer-intern",
          // Legacy ids kept so saved drafts still see their questions.
          "software-engineering-intern",
          "full-stack-engineer",
        ].includes(r),
      ),
    fields: [
      { id: "eng_wellbuilt_product", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "eng_wellbuilt_product", heading: "Describe a product you've used recently that felt exceptionally well-built. What made it stand out?", voice: true, validate: nonEmpty("eng_wellbuilt_product", "Tell us about one.") },
      { id: "eng_one_week_build", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "eng_one_week_build", heading: "If you had one week to improve Accqui, what would you build first?", voice: true, validate: nonEmpty("eng_one_week_build", "What would you build?") },
      { id: "eng_github_project", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "eng_github_project", heading: "Share a GitHub or technical project you're proud of.", voice: true, validate: nonEmpty("eng_github_project", "A link or a description works.") },
    ],
  },
  {
    id: "role-ai",
    kind: "group",
    chapter: "Role questions",
    legacyStep: 6,
    heading: "A few AI questions",
    showIf: (a) => readArray(a.role_interests).some((r) => ["ai-engineer"].includes(r)),
    fields: [
      { id: "ai_useful_product", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "ai_useful_product", heading: "What AI product do you think is genuinely useful, and why?", voice: true, validate: nonEmpty("ai_useful_product", "Tell us about one.") },
      { id: "ai_automate_process", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "ai_automate_process", heading: "If you could automate one process at Accqui today, what would it be?", voice: true, validate: nonEmpty("ai_automate_process", "What would you automate?") },
      { id: "ai_built_with_llms", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "ai_built_with_llms", heading: "Have you built anything using LLMs, agents, automation tools, or machine learning?", voice: true, validate: nonEmpty("ai_built_with_llms", "Tell us what you've built, or that you haven't yet.") },
    ],
  },
  {
    id: "role-founding",
    kind: "group",
    chapter: "Role questions",
    legacyStep: 6,
    heading: "Founding engineer",
    showIf: (a) => readArray(a.role_interests).some((r) => ["founding-engineer"].includes(r)),
    fields: [
      { id: "founding_handle_ambiguity", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "founding_handle_ambiguity", heading: "Startups move fast and often have incomplete requirements. How do you handle ambiguity?", voice: true, validate: nonEmpty("founding_handle_ambiguity", "How do you handle it?") },
      { id: "founding_built_from_scratch", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "founding_built_from_scratch", heading: "Tell us about a time you built something from scratch.", voice: true, validate: nonEmpty("founding_built_from_scratch", "Tell us about one time.") },
    ],
  },
  {
    id: "role-design",
    kind: "group",
    chapter: "Role questions",
    legacyStep: 6,
    heading: "A few design questions",
    showIf: (a) =>
      readArray(a.role_interests).some((r) =>
        ["ui-ux-designer", "product-designer", "graphic-designer"].includes(r),
      ),
    fields: [
      { id: "design_proud_of", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "design_proud_of", heading: "Share a design you've created that you're proud of.", voice: true, validate: nonEmpty("design_proud_of", "A link or a description works.") },
      { id: "design_exceptional_example", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "design_exceptional_example", heading: "Show us one website or app with exceptional design and explain why.", voice: true, validate: nonEmpty("design_exceptional_example", "Which one, and why?") },
      { id: "design_first_improvement", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "design_first_improvement", heading: "After exploring Accqui, what's the first design improvement you'd make?", voice: true, validate: nonEmpty("design_first_improvement", "What would you change first?") },
    ],
  },
  {
    id: "role-carousel",
    kind: "textarea",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "carousel_concept",
    heading: "Describe a 3-slide carousel concept explaining a problem renters face.",
    showIf: (a) => readArray(a.role_interests).some((r) => ["carousel-designer"].includes(r)),
    validate: nonEmpty("carousel_concept", "Outline the three slides."),
  },
  {
    id: "role-content",
    kind: "textarea",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "content_linkedin_post",
    heading: "Write a LinkedIn post introducing Accqui to someone hearing about it for the first time.",
    showIf: (a) => readArray(a.role_interests).some((r) => ["content-creator", "content-head"].includes(r)),
    validate: nonEmpty("content_linkedin_post", "Write the post."),
  },
  {
    id: "role-script",
    kind: "textarea",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "script_reel",
    heading: "Write a 30-second Instagram Reel script about a frustrating rental experience.",
    showIf: (a) => readArray(a.role_interests).some((r) => ["script-writer"].includes(r)),
    validate: nonEmpty("script_reel", "Write the script."),
  },
  {
    id: "role-social",
    kind: "textarea",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "social_grow_ig",
    heading: "How would you grow Accqui's Instagram account from 0 to 1,000 followers?",
    showIf: (a) =>
      readArray(a.role_interests).some((r) =>
        ["social-growth-lead", "social-growth-intern", "social-media-creator"].includes(r),
      ),
    validate: nonEmpty("social_grow_ig", "Walk us through your plan."),
  },
  {
    id: "role-video",
    kind: "textarea",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "video_idea",
    heading: "Describe a video idea that could help renters immediately relate to Accqui.",
    showIf: (a) => readArray(a.role_interests).some((r) => ["video-creator"].includes(r)),
    validate: nonEmpty("video_idea", "Pitch the idea."),
  },
  {
    id: "role-productops",
    kind: "voice",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "ops_identify_inefficiencies",
    heading: "How would you identify inefficiencies in a process you've never seen before?",
    voice: true,
    showIf: (a) =>
      readArray(a.role_interests).some((r) =>
        [
          "business-operations-lead",
          "business-operations-intern",
          "product-ops-intern",
          "operations-intern",
        ].includes(r),
      ),
    validate: nonEmpty("ops_identify_inefficiencies", "How would you approach it?"),
  },
  {
    id: "role-strategy",
    kind: "voice",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "strategy_trusted_brand",
    heading: "What would you focus on first to help Accqui become a trusted brand across UK universities?",
    voice: true,
    showIf: (a) => readArray(a.role_interests).some((r) => ["business-strategy-intern"].includes(r)),
    validate: nonEmpty("strategy_trusted_brand", "Where would you start?"),
  },
  {
    id: "role-community",
    kind: "voice",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "community_build_engaged",
    heading: "How would you build an engaged community around Accqui?",
    voice: true,
    showIf: (a) => readArray(a.role_interests).some((r) => ["community-manager"].includes(r)),
    validate: nonEmpty("community_build_engaged", "How would you build it?"),
  },
  {
    id: "role-ambassador",
    kind: "voice",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "ambassador_intro_campus",
    heading: "How would you introduce Accqui to students on your campus?",
    voice: true,
    showIf: (a) => readArray(a.role_interests).some((r) => ["university-ambassador"].includes(r)),
    validate: nonEmpty("ambassador_intro_campus", "What's your approach?"),
  },
  {
    id: "role-research",
    kind: "group",
    chapter: "Role questions",
    legacyStep: 6,
    heading: "A few research questions",
    showIf: (a) => readArray(a.role_interests).some((r) => ["research-intern", "research-lead"].includes(r)),
    fields: [
      { id: "research_worth_solving", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "research_worth_solving", heading: "How would you determine whether a problem is worth solving?", voice: true, validate: nonEmpty("research_worth_solving", "How would you decide?") },
      { id: "research_methods", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "research_methods", heading: "What research methods would you use to understand renters better?", voice: true, validate: nonEmpty("research_methods", "Which methods, and why?") },
    ],
  },
  {
    id: "role-partnership",
    kind: "voice",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "partnership_orgs_first",
    heading: "Which organisations would you approach first to help Accqui grow, and why?",
    voice: true,
    showIf: (a) =>
      readArray(a.role_interests).some((r) =>
        ["partnerships-intern", "partnership-intern"].includes(r),
      ),
    validate: nonEmpty("partnership_orgs_first", "Who, and why?"),
  },
  {
    id: "role-legal",
    kind: "voice",
    chapter: "Role questions",
    legacyStep: 6,
    questionKey: "legal_tenant_challenge",
    heading: "What do you think is the biggest challenge tenants face from a legal or policy perspective?",
    voice: true,
    showIf: (a) =>
      readArray(a.role_interests).some((r) =>
        ["legal-team-intern", "legal-policy-intern"].includes(r),
      ),
    validate: nonEmpty("legal_tenant_challenge", "What's the biggest one?"),
  },

  // ════════ Almost there — Why Accqui + CV + consent (one card) ════════
  {
    id: "why-consent",
    kind: "group",
    chapter: "Almost there",
    legacyStep: 6,
    heading: "Almost there.",
    helper: "Your CV: PDF or Word doc · up to 25 MB.",
    fields: [
      {
        id: "accqui_attention",
        kind: "voice",
        chapter: "Almost there",
        legacyStep: 3,
        questionKey: "accqui_attention",
        heading: "Why do you want to join Accqui?",
        voice: true,
        validate: nonEmpty("accqui_attention", "Tell us why, in your own words."),
      },
      {
        id: "cv",
        kind: "file",
        chapter: "Almost there",
        legacyStep: 6,
        uploadKind: "cv",
        heading: "Upload your CV / résumé",
        validate: nonEmpty("cv_present", "Attach your CV to continue. PDF or Word doc."),
      },
      {
        id: "gdpr_agreed",
        kind: "gdpr",
        chapter: "Almost there",
        legacyStep: 6,
        questionKey: "gdpr_agreed",
        heading: "",
        validate: (a) =>
          a.gdpr_agreed === "yes"
            ? null
            : "Please tick the box to confirm you're happy for us to store your application.",
      },
    ],
  },

  // ════════ TERMINAL ════════
  {
    id: "submit",
    kind: "submit",
    chapter: "Almost there",
    legacyStep: 6,
    heading: "Ready when you are.",
  },
];

/** All non-conditional screens, for tests + length estimates. */
export const ALL_SCREEN_IDS = SCREENS.map((s) => s.id);

/** Resolve the visible sequence given the current answers (skips failed showIf). */
export function visibleScreens(answers: AnswerMap): ScreenConfig[] {
  return SCREENS.filter((s) => !s.showIf || s.showIf(answers));
}

/**
 * The blocking error for a screen given the current answers, or null if it
 * passes. Single source of truth used by BOTH the engine's Continue gate and
 * resumeIndex, so a grouped screen is gated identically wherever it's checked.
 * For a group, every sub-field's validate must pass (first failure wins). The
 * email-otp gate is engine-special (needs verification state) and handled in
 * FlowEngine, not here — those screens have no validate() so they return null.
 */
export function screenError(s: ScreenConfig, answers: AnswerMap): string | null {
  if (s.kind === "group") {
    for (const f of s.fields ?? []) {
      // A field with a showIf only counts when its predicate holds — an inline
      // follow-up (e.g. issue_story under issues_experienced) must not block
      // Continue while it is hidden.
      if (f.showIf && !f.showIf(answers)) continue;
      if (f.validate) {
        const err = f.validate(answers);
        if (err) return err;
      }
    }
    return null;
  }
  if (s.validate) return s.validate(answers);
  return null;
}

/**
 * Find the screen index a returning applicant should resume at: the first
 * visible screen whose validate() fails (i.e. first unanswered required
 * question). Interstitials/submit are skipped in the scan. If everything
 * passes, returns the index of the submit screen.
 */
export function resumeIndex(answers: AnswerMap): number {
  const vis = visibleScreens(answers);
  for (let i = 0; i < vis.length; i++) {
    const s = vis[i];
    if (s.kind === "interstitial" || s.kind === "submit") continue;
    if (screenError(s, answers)) return i;
  }
  // All required answered — land on submit (last screen).
  return Math.max(0, vis.length - 1);
}
