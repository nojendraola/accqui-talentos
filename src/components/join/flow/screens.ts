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
  // Grouped basics — phone + location + university on ONE card. Each sub-field
  // keeps its own kind/questionKey/legacyStep, so it writes to the exact same
  // applicants column as before; this is pure layout. Sub-headings are "" because
  // PhoneInput / LocationInput / TextInput(university) each draw their own label.
  {
    id: "basics-details",
    kind: "group",
    chapter: "The basics",
    legacyStep: 1,
    heading: "A few quick details",
    helper: "Your phone is only used if we invite you to interview — never marketing.",
    fields: [
      {
        id: "phone",
        kind: "phone",
        chapter: "The basics",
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
        id: "location",
        kind: "location",
        chapter: "The basics",
        legacyStep: 1,
        heading: "",
        validate: (a) =>
          (a.country ?? "").trim().length > 0
            ? null
            : "Tell us where you're based — country at least.",
      },
      {
        id: "university",
        kind: "text",
        chapter: "The basics",
        legacyStep: 1,
        questionKey: "university",
        heading: "",
        placeholder: "e.g. University of Leeds, IIT Bombay, NYU…",
        validate: nonEmpty("university", "Where did you study? Any name works."),
      },
    ],
  },
  // Grouped basics — roles + availability + links on ONE card. roles/availability
  // renderers draw no question label, so their sub-headings carry the question;
  // LinksInput draws its own four labels under the group sub-heading.
  {
    id: "basics-fit",
    kind: "group",
    chapter: "The basics",
    legacyStep: 1,
    heading: "What pulls you in — and when could you start?",
    fields: [
      {
        id: "roles",
        kind: "roles",
        chapter: "The basics",
        legacyStep: 1,
        questionKey: "role_interests",
        heading: "What kind of work pulls you in? Pick up to three.",
        max: 3,
        validate: nonEmptyArray(
          "role_interests",
          "Pick at least one role — up to three.",
        ),
      },
      {
        id: "availability",
        kind: "textarea",
        chapter: "The basics",
        legacyStep: 1,
        questionKey: "availability",
        heading: "When could you start, and how much time?",
        placeholder: "e.g. 15 hrs/week from September, full-time from January",
        validate: nonEmpty("availability", "Tell us when you could start and how much time."),
      },
      {
        id: "links",
        kind: "links",
        chapter: "The basics",
        legacyStep: 1,
        heading: "Anywhere we can see more of you? All optional.",
        optional: true,
      },
    ],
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

  // ════════ CHAPTER B — Your story (candidate_answers, step 2) ════════
  {
    id: "about_leadership",
    kind: "voice",
    chapter: "Your story",
    legacyStep: 2,
    questionKey: "about_leadership",
    heading: "Tell us about a time you led something.",
    helper:
      "A team, a project, a society, a group chat that got organised — anything. What did you do, what happened?",
    voice: true,
    validate: nonEmpty(
      "about_leadership",
      "We'd love to hear one example — anything counts.",
    ),
  },
  {
    id: "about_proud",
    kind: "voice",
    chapter: "Your story",
    legacyStep: 2,
    questionKey: "about_proud",
    heading: "What have you made or done that you're proud of?",
    voice: true,
    validate: nonEmpty(
      "about_proud",
      "Pick one thing you're proud of and tell us about it.",
    ),
  },
  {
    id: "about_hard_problem",
    kind: "voice",
    chapter: "Your story",
    legacyStep: 2,
    questionKey: "about_hard_problem",
    heading: "Describe a hard problem you solved, and how you cracked it.",
    voice: true,
    validate: nonEmpty("about_hard_problem", "Tell us about one hard problem and how you cracked it."),
  },
  {
    id: "about_motivation",
    kind: "voice",
    chapter: "Your story",
    legacyStep: 2,
    questionKey: "about_motivation",
    heading: "Why Accqui? Why now?",
    helper: "Be honest. We read every answer.",
    voice: true,
    validate: nonEmpty(
      "about_motivation",
      "Tell us, in your own words. There's no wrong answer.",
    ),
  },
  // Startup yes/no + its detail on one card — the "tell us about it" follow-up
  // reveals inline (per-field showIf) when they answer yes, instead of being a
  // separate screen.
  {
    id: "story-startup",
    kind: "group",
    chapter: "Your story",
    legacyStep: 2,
    heading: "Startup experience",
    fields: [
      {
        id: "about_startup",
        kind: "yesno",
        chapter: "Your story",
        legacyStep: 2,
        questionKey: "about_startup",
        heading: "Have you worked at, or started, a startup before?",
        options: YESNO,
        validate: nonEmpty("about_startup", "Let us know — yes or no."),
      },
      {
        id: "about_startup_detail",
        kind: "voice",
        chapter: "Your story",
        legacyStep: 2,
        questionKey: "about_startup_detail",
        heading: "Tell us about it.",
        voice: true,
        showIf: (a) => a.about_startup === "yes",
        validate: nonEmpty("about_startup_detail", "Tell us a little about it."),
      },
    ],
  },

  // ════════ CHAPTER C — What you've built (step 3) ════════
  // "What you've built" + its links on one card (links is the optional follow-on).
  {
    id: "built-work",
    kind: "group",
    chapter: "What you've built",
    legacyStep: 3,
    heading: "What you've built",
    helper: "A project, a product, a design, a piece of writing, an event you ran. Anything that's yours.",
    fields: [
      {
        id: "built_what",
        kind: "voice",
        chapter: "What you've built",
        legacyStep: 3,
        questionKey: "built_what",
        heading: "What have you built or made? Tell us about one thing in detail.",
        voice: true,
        validate: nonEmpty(
          "built_what",
          "Tell us about one thing you've made — anything that's yours.",
        ),
      },
      {
        id: "built_links",
        kind: "voice",
        chapter: "What you've built",
        legacyStep: 3,
        questionKey: "built_links",
        heading: "Links to it? Drop them here — GitHub, a live URL, a doc. (optional)",
        voice: true,
        optional: true,
      },
    ],
  },
  {
    id: "built_involvement",
    kind: "voice",
    chapter: "What you've built",
    legacyStep: 3,
    questionKey: "built_involvement",
    heading: "Clubs, societies, side projects, communities you've been part of?",
    voice: true,
    validate: nonEmpty("built_involvement", "Anything counts — even one."),
  },
  {
    id: "cv",
    kind: "file",
    chapter: "What you've built",
    legacyStep: 3,
    uploadKind: "cv",
    heading: "Got a CV?",
    helper: "PDF or Word doc · up to 25 MB.",
    validate: nonEmpty("cv_present", "Attach your CV to continue — PDF or Word doc."),
  },
  {
    id: "portfolio",
    kind: "file",
    chapter: "What you've built",
    legacyStep: 3,
    uploadKind: "portfolio",
    heading: "Portfolio or work samples?",
    helper: "Optional. PDF or images · up to 25 MB.",
    optional: true,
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
    heading: "Anything else you'd like us to know?",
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
