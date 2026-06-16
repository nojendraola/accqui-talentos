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
const YESNO: ScreenOption[] = [
  { id: "yes", label: "Yes" },
  { id: "no", label: "No" },
];

// "None — I was lucky" lets a renter with no problems answer honestly while
// the question stays mandatory; it also gates the "describe what happened"
// follow-up so a lucky renter is never forced to describe a non-issue.
const NO_ISSUES = "None — I was lucky";

const ISSUE_OPTIONS: ScreenOption[] = [
  "Deposit disputes",
  "Maintenance issues",
  "Scam listings",
  "Hidden fees",
  "Guarantor problems",
  "Utility setup problems",
  "Poor communication",
  "Other",
  NO_ISSUES,
].map((s) => ({ id: s, label: s }));

const CAPTURE_TOOL_OPTIONS: ScreenOption[] = [
  "Phone camera",
  "WhatsApp",
  "Snapchat",
  "Inventory report",
  "Other",
].map((s) => ({ id: s, label: s }));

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
  "1–3 months",
  "3–6 months",
  "6–12 months",
  "Flexible",
].map((s) => ({ id: s, label: s }));

// ── The sequence ──────────────────────────────────────────────────────────

export const SCREENS: ScreenConfig[] = [
  // ════════ CHAPTER A — Basics (applicants columns via saveDraft) ════════
  {
    id: "name",
    kind: "name",
    chapter: "The basics",
    legacyStep: 1,
    questionKey: "full_name",
    heading: "First things first — what's your name?",
    helper: "Whatever you'd like us to call you.",
    placeholder: "Your full name",
    validate: (a) =>
      (a.full_name ?? "").trim().length >= 2
        ? null
        : "Your name, please — at least two characters.",
  },
  {
    id: "email",
    kind: "email-otp",
    chapter: "The basics",
    legacyStep: 1,
    questionKey: "email",
    heading: "Where can we reach you?",
    helper: "We'll send a 6-digit code to verify it's really you.",
    placeholder: "you@example.com",
    // Validation handled by the OTP gate in the engine (emailVerified).
  },
  // ════════ SECTION 1 — Basic information ════════
  // Country of living — reuses the location renderer (country + city).
  {
    id: "location",
    kind: "location",
    chapter: "Basic information",
    legacyStep: 1,
    heading: "Where are you currently living?",
    helper: "Country first — we'll narrow it down from there.",
    validate: (a) =>
      (a.country ?? "").trim().length > 0
        ? null
        : "Tell us where you're based — country at least.",
  },
  // Study details on one card — university + course + year.
  {
    id: "basics-study",
    kind: "group",
    chapter: "Basic information",
    legacyStep: 1,
    heading: "Where are you studying?",
    fields: [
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
    ],
  },
  // Logistics on one card — phone + available start date + duration.
  {
    id: "basics-logistics",
    kind: "group",
    chapter: "Basic information",
    legacyStep: 1,
    heading: "A few quick logistics",
    helper: "Your phone is only used if we invite you to interview — never marketing.",
    fields: [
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
            : "That doesn't look like a phone number — include the full number, e.g. +44 7700 900123.";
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
    ],
  },
  // Links — optional.
  {
    id: "links",
    kind: "links",
    chapter: "Basic information",
    legacyStep: 1,
    heading: "Anywhere we can see more of you?",
    helper: "All optional — LinkedIn, a portfolio, GitHub, X.",
    optional: true,
  },
  // CV / résumé — required (UploadField provides the skip escape hatch).
  {
    id: "cv",
    kind: "file",
    chapter: "Basic information",
    legacyStep: 1,
    uploadKind: "cv",
    heading: "Upload your CV / résumé",
    helper: "PDF or Word doc · up to 25 MB.",
    validate: nonEmpty("cv_present", "Attach your CV to continue — PDF or Word doc."),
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
      "Pick at least one role — up to three.",
    ),
  },

  // ════════ INTERSTITIAL 1 ════════
  {
    id: "ix-after-basics",
    kind: "interstitial",
    chapter: "The basics",
    legacyStep: 1,
    heading: "",
    interstitial: {
      emoji: "✨",
      eyebrow: "Nicely done",
      body: "That's the admin out of the way. Now the part we actually care about — how you think. We're building something for real people, and we're interested in how you think, learn, and solve problems.",
    },
  },

  // ════════ SECTION 3 — About you (candidate_answers, step 2) ════════
  {
    id: "about-you-1",
    kind: "group",
    chapter: "About you",
    legacyStep: 2,
    heading: "About you",
    fields: [
      {
        id: "about_built_proud",
        kind: "voice",
        chapter: "About you",
        legacyStep: 2,
        questionKey: "about_built_proud",
        heading: "Tell us about something you've built, created, improved, or contributed to that you're genuinely proud of.",
        voice: true,
        validate: nonEmpty("about_built_proud", "Tell us about one thing you're proud of."),
      },
      {
        id: "about_self_taught",
        kind: "voice",
        chapter: "About you",
        legacyStep: 2,
        questionKey: "about_self_taught",
        heading: "What's something you've taught yourself in the last 12 months?",
        voice: true,
        validate: nonEmpty("about_self_taught", "Anything you picked up on your own counts."),
      },
    ],
  },
  {
    id: "about-you-2",
    kind: "group",
    chapter: "About you",
    legacyStep: 2,
    heading: "Beyond the CV",
    fields: [
      {
        id: "about_outside_studies",
        kind: "voice",
        chapter: "About you",
        legacyStep: 2,
        questionKey: "about_outside_studies",
        heading: "What have you been involved in outside your studies or work?",
        helper:
          "Societies, sports, volunteering, hackathons, open-source, freelancing, content, side projects, communities — anything.",
        voice: true,
        validate: nonEmpty("about_outside_studies", "Even one thing — what have you been part of?"),
      },
      {
        id: "about_representative",
        kind: "voice",
        chapter: "About you",
        legacyStep: 2,
        questionKey: "about_representative",
        heading: "Is there a project, achievement, community, or experience that best represents who you are? (optional)",
        voice: true,
        optional: true,
      },
    ],
  },

  // ════════ SECTION 4 — Startup thinking (candidate_answers, step 3) ════════
  {
    id: "startup-1",
    kind: "group",
    chapter: "Startup thinking",
    legacyStep: 3,
    heading: "Startup thinking",
    fields: [
      {
        id: "startup_first_focus",
        kind: "voice",
        chapter: "Startup thinking",
        legacyStep: 3,
        questionKey: "startup_first_focus",
        heading: "You're joining a startup with no customers, no funding, and a very small team. What would you focus on first, and why?",
        voice: true,
        validate: nonEmpty("startup_first_focus", "Tell us where you'd start."),
      },
      {
        id: "startup_common_mistake",
        kind: "voice",
        chapter: "Startup thinking",
        legacyStep: 3,
        questionKey: "startup_common_mistake",
        heading: "What's one mistake you think most startups make when launching products? (optional)",
        voice: true,
        optional: true,
      },
      {
        id: "startup_100_30",
        kind: "voice",
        chapter: "Startup thinking",
        legacyStep: 3,
        questionKey: "startup_100_30",
        heading: "If you had £100 and 30 days to help Accqui grow, what would you do?",
        voice: true,
        validate: nonEmpty("startup_100_30", "What would you do with £100 and 30 days?"),
      },
    ],
  },
  {
    id: "startup-2",
    kind: "group",
    chapter: "Startup thinking",
    legacyStep: 3,
    heading: "A bit more",
    fields: [
      {
        id: "startup_solved_undirected",
        kind: "voice",
        chapter: "Startup thinking",
        legacyStep: 3,
        questionKey: "startup_solved_undirected",
        heading: "Tell us about a time you solved a problem without being told exactly what to do.",
        voice: true,
        validate: nonEmpty("startup_solved_undirected", "Tell us about one time."),
      },
      {
        id: "startup_why_earlystage",
        kind: "voice",
        chapter: "Startup thinking",
        legacyStep: 3,
        questionKey: "startup_why_earlystage",
        heading: "Why are you interested in working with an early-stage startup?",
        voice: true,
        validate: nonEmpty("startup_why_earlystage", "Be honest — why this?"),
      },
    ],
  },

  // ════════ SECTION 5 — Accqui (candidate_answers, step 3) ════════
  {
    id: "accqui-1",
    kind: "group",
    chapter: "Accqui",
    legacyStep: 3,
    heading: "About Accqui",
    fields: [
      {
        id: "accqui_attention",
        kind: "voice",
        chapter: "Accqui",
        legacyStep: 3,
        questionKey: "accqui_attention",
        heading: "What caught your attention about Accqui?",
        voice: true,
        validate: nonEmpty("accqui_attention", "What drew you in?"),
      },
      {
        id: "accqui_one_improvement",
        kind: "voice",
        chapter: "Accqui",
        legacyStep: 3,
        questionKey: "accqui_one_improvement",
        heading: "After exploring Accqui, what is one thing you would improve?",
        voice: true,
        validate: nonEmpty("accqui_one_improvement", "One thing you'd improve."),
      },
      {
        id: "accqui_renter_struggle",
        kind: "voice",
        chapter: "Accqui",
        legacyStep: 3,
        questionKey: "accqui_renter_struggle",
        heading: "What do you think renters struggle with the most today?",
        voice: true,
        validate: nonEmpty("accqui_renter_struggle", "What's the biggest struggle?"),
      },
    ],
  },
  {
    id: "accqui-2",
    kind: "group",
    chapter: "Accqui",
    legacyStep: 3,
    heading: "If you joined",
    fields: [
      {
        id: "accqui_first_thing",
        kind: "voice",
        chapter: "Accqui",
        legacyStep: 3,
        questionKey: "accqui_first_thing",
        heading: "If you joined Accqui tomorrow, what would be the first thing you'd work on?",
        voice: true,
        validate: nonEmpty("accqui_first_thing", "Where would you start?"),
      },
      {
        id: "accqui_learning_goal",
        kind: "voice",
        chapter: "Accqui",
        legacyStep: 3,
        questionKey: "accqui_learning_goal",
        heading: "What do you want to learn from this internship? (optional)",
        voice: true,
        optional: true,
      },
    ],
  },

  // ════════ CHAPTER D — Your renting story (step 4) ════════
  {
    id: "ever_rented",
    kind: "yesno",
    chapter: "Your renting story",
    legacyStep: 4,
    questionKey: "ever_rented",
    heading: "Have you rented accommodation before?",
    options: YESNO,
    autoAdvance: true,
    validate: nonEmpty("ever_rented", "Let us know — yes or no."),
  },
  // Renting experience on one card — the "describe what happened" follow-up
  // reveals inline only when a REAL issue is picked. Group showIf gates the whole
  // card to renters, so sub-fields no longer need the ever_rented check.
  {
    id: "renting-experience",
    kind: "group",
    chapter: "Your renting story",
    legacyStep: 4,
    heading: "Your renting experience",
    showIf: (a) => a.ever_rented === "yes",
    fields: [
      {
        id: "most_frustrating_part",
        kind: "voice",
        chapter: "Your renting story",
        legacyStep: 4,
        questionKey: "most_frustrating_part",
        heading: "What was the most frustrating part of renting?",
        voice: true,
        validate: nonEmpty("most_frustrating_part", "Tell us what got under your skin."),
      },
      {
        id: "issues_experienced",
        kind: "multi",
        chapter: "Your renting story",
        legacyStep: 4,
        questionKey: "issues_experienced",
        heading: "Have you experienced any of these? Pick any — or “None — I was lucky”.",
        options: ISSUE_OPTIONS,
        validate: nonEmptyArray("issues_experienced", "Pick at least one — or “None — I was lucky”."),
      },
      {
        id: "issue_story",
        kind: "voice",
        chapter: "Your renting story",
        legacyStep: 4,
        questionKey: "issue_story",
        heading: "Please describe what happened.",
        voice: true,
        showIf: (a) => readArray(a.issues_experienced).some((v) => v !== NO_ISSUES),
        validate: nonEmpty("issue_story", "Tell us what happened."),
      },
    ],
  },
  // The two near-duplicate "what would help?" prompts on one card, both optional
  // (you keep the data when given; you no longer hard-block on near-duplicates).
  {
    id: "renting-wishes",
    kind: "group",
    chapter: "Your renting story",
    legacyStep: 4,
    heading: "What would have made it better?",
    showIf: (a) => a.ever_rented === "yes",
    fields: [
      {
        id: "wished_existed",
        kind: "voice",
        chapter: "Your renting story",
        legacyStep: 4,
        questionKey: "wished_existed",
        heading: "What do you wish existed that would have made renting easier? (optional)",
        voice: true,
        optional: true,
      },
      {
        id: "ai_assistant_wish",
        kind: "voice",
        chapter: "Your renting story",
        legacyStep: 4,
        questionKey: "ai_assistant_wish",
        heading: "If you had a company helping you rent, what would you want it to do? (optional)",
        voice: true,
        optional: true,
      },
    ],
  },

  // ════════ CHAPTER E — Move-in & moving on (step 5) ════════
  // Move-in context on one card — viewing wishes + whether it matched, with the
  // "issues after moving" follow-up revealing inline (and optional) only when it
  // did NOT match.
  {
    id: "movein-context",
    kind: "group",
    chapter: "Move-in & moving on",
    legacyStep: 5,
    heading: "Before & after move-in",
    showIf: (a) => a.ever_rented === "yes",
    fields: [
      {
        id: "viewing_info_wanted",
        kind: "voice",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "viewing_info_wanted",
        heading: "What information did you wish you had before viewing?",
        voice: true,
        validate: nonEmpty(
          "viewing_info_wanted",
          "Anything you'd have wanted to know up front.",
        ),
      },
      {
        id: "property_matched_listing",
        kind: "yesno",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "property_matched_listing",
        heading: "Did the property match the listing?",
        options: YESNO,
        validate: nonEmpty("property_matched_listing", "Yes or no — did it match?"),
      },
      {
        id: "issues_after_moving",
        kind: "voice",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "issues_after_moving",
        heading: "Did you discover issues after moving in? (optional)",
        voice: true,
        showIf: (a) => a.property_matched_listing === "no",
        optional: true,
      },
    ],
  },
  {
    id: "took_photos_videos",
    kind: "yesno",
    chapter: "Move-in & moving on",
    legacyStep: 5,
    questionKey: "took_photos_videos",
    heading: "Did you take photos or videos on move-in day?",
    options: YESNO,
    autoAdvance: true,
    showIf: (a) => a.ever_rented === "yes",
    validate: nonEmpty("took_photos_videos", "Yes or no?"),
  },
  // Grouped photo branch — the 4 micro-questions on ONE card. The GROUP's showIf
  // gates the whole branch (only photo-takers see it); sub-fields drop their own
  // showIf + autoAdvance (a group field must never advance the whole flow). Each
  // keeps its questionKey/validate, so candidate_answers writes are unchanged.
  {
    id: "movein-photos",
    kind: "group",
    chapter: "Move-in & moving on",
    legacyStep: 5,
    heading: "About those move-in photos",
    showIf: (a) => a.ever_rented === "yes" && a.took_photos_videos === "yes",
    fields: [
      {
        id: "capture_tool",
        kind: "single",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "capture_tool",
        heading: "What did you use?",
        options: CAPTURE_TOOL_OPTIONS,
        validate: nonEmpty("capture_tool", "Which one?"),
      },
      {
        id: "storage_location",
        kind: "text",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "storage_location",
        heading: "Where were they stored?",
        placeholder: "e.g. my phone, Google Photos, a WhatsApp chat",
        validate: nonEmpty("storage_location", "Where did they live — phone, cloud, a chat?"),
      },
      {
        id: "needed_later",
        kind: "yesno",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "needed_later",
        heading: "Did you need them later?",
        options: YESNO,
        validate: nonEmpty("needed_later", "Yes or no?"),
      },
      {
        id: "easy_to_find",
        kind: "yesno",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "easy_to_find",
        heading: "Could you find them easily?",
        options: YESNO,
        validate: nonEmpty("easy_to_find", "Yes or no?"),
      },
    ],
  },
  {
    id: "unfair_deduction",
    kind: "yesno",
    chapter: "Move-in & moving on",
    legacyStep: 5,
    questionKey: "unfair_deduction",
    heading: "Have you experienced an unfair deposit deduction?",
    options: YESNO,
    autoAdvance: true,
    showIf: (a) => a.ever_rented === "yes",
    validate: nonEmpty("unfair_deduction", "Yes or no?"),
  },
  // Grouped deduction branch — reason + evidence + outcome on ONE card. GROUP
  // showIf gates it to renters who hit a deduction; sub-fields keep their keys
  // and validators, drop their own showIf + autoAdvance.
  {
    id: "movein-deduction",
    kind: "group",
    chapter: "Move-in & moving on",
    legacyStep: 5,
    heading: "About that deposit deduction",
    showIf: (a) => a.ever_rented === "yes" && a.unfair_deduction === "yes",
    fields: [
      {
        id: "deduction_reason",
        kind: "voice",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "deduction_reason",
        heading: "What was the reason given?",
        voice: true,
        validate: nonEmpty("deduction_reason", "What reason were you given?"),
      },
      {
        id: "had_evidence",
        kind: "yesno",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "had_evidence",
        heading: "Did you have evidence?",
        options: YESNO,
        validate: nonEmpty("had_evidence", "Yes or no?"),
      },
      {
        id: "challenge_successful",
        kind: "yesno",
        chapter: "Move-in & moving on",
        legacyStep: 5,
        questionKey: "challenge_successful",
        heading: "Were you successful in challenging it?",
        options: YESNO,
        validate: nonEmpty("challenge_successful", "Yes or no?"),
      },
    ],
  },
  {
    id: "one_problem_to_solve",
    kind: "voice",
    chapter: "Move-in & moving on",
    legacyStep: 5,
    questionKey: "one_problem_to_solve",
    heading: "If Accqui could solve one renting problem for you, what would it be?",
    voice: true,
    showIf: (a) => a.ever_rented === "yes",
    validate: nonEmpty(
      "one_problem_to_solve",
      "Just one — the one that matters most.",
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
        ["software-engineering-intern", "full-stack-engineer"].includes(r),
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
      { id: "ai_built_with_llms", kind: "voice", chapter: "Role questions", legacyStep: 6, questionKey: "ai_built_with_llms", heading: "Have you built anything using LLMs, agents, automation tools, or machine learning?", voice: true, validate: nonEmpty("ai_built_with_llms", "Tell us what you've built — or that you haven't yet.") },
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
    showIf: (a) => readArray(a.role_interests).some((r) => ["social-media-creator"].includes(r)),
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
    showIf: (a) => readArray(a.role_interests).some((r) => ["product-ops-intern", "operations-intern"].includes(r)),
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
    showIf: (a) => readArray(a.role_interests).some((r) => ["partnership-intern"].includes(r)),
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
    showIf: (a) => readArray(a.role_interests).some((r) => ["legal-policy-intern"].includes(r)),
    validate: nonEmpty("legal_tenant_challenge", "What's the biggest one?"),
  },

  // ════════ CHAPTER F — Community & beta (step 6) ════════
  // The "stay involved" consents screen was removed — research / community /
  // beta are now covered by agreeing to the privacy policy + T&C (the gdpr step),
  // and granted on submit in submitApplication. The free-text note stays as its
  // own short screen.
  {
    id: "intro_note",
    kind: "voice",
    chapter: "Almost there",
    legacyStep: 6,
    questionKey: "intro_note",
    heading: "Is there anything about you that wouldn't appear on a CV that you think we should know?",
    voice: true,
    validate: nonEmpty("intro_note", "Anything at all — even a line."),
  },
  {
    id: "video",
    kind: "video",
    chapter: "Almost there",
    legacyStep: 6,
    heading: "A 60-second hello?",
    helper: "Totally optional, but a lovely way to stand out.",
    optional: true,
  },
  {
    id: "gdpr_agreed",
    kind: "gdpr",
    chapter: "Almost there",
    legacyStep: 6,
    questionKey: "gdpr_agreed",
    heading: "One last thing.",
    validate: (a) =>
      a.gdpr_agreed === "yes"
        ? null
        : "Please tick the box to confirm you're happy for us to store your application.",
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
