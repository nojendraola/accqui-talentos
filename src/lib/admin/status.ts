// Shared helpers for the admin dashboard: human labels and badge colours for
// the application_status enum, plus a resolver from candidate_answers
// question_key → the original prompt text (so admins read questions, not keys).
import type { Database } from "@/lib/supabase/types";

export type ApplicationStatus = Database["public"]["Enums"]["application_status"];

// All enum values, in pipeline order — the single source of truth for the
// StatusControl and any filter UI.
export const APPLICATION_STATUSES: ApplicationStatus[] = [
  "new",
  "ai_reviewed",
  "manual_review",
  "shortlisted",
  "interview_invited",
  "interview_booked",
  "interview_complete",
  "task_sent",
  "offer",
  "accepted",
  "waitlisted",
  "rejected",
  "withdrawn",
];

export function isApplicationStatus(value: string): value is ApplicationStatus {
  return (APPLICATION_STATUSES as string[]).includes(value);
}

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  new: "New",
  ai_reviewed: "AI reviewed",
  manual_review: "Manual review",
  shortlisted: "Shortlisted",
  interview_invited: "Interview invited",
  interview_booked: "Interview booked",
  interview_complete: "Interview complete",
  task_sent: "Task sent",
  offer: "Offer",
  accepted: "Accepted",
  waitlisted: "Waitlisted",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

// Badge styling per status. Calm, premium palette — soft tints rather than
// loud blocks, to match the rounded admin aesthetic.
type BadgeStyle = { bg: string; fg: string; ring: string };

export const STATUS_BADGE: Record<ApplicationStatus, BadgeStyle> = {
  new: { bg: "#EEF2FB", fg: "#1E3A6E", ring: "#C7D4ED" },
  ai_reviewed: { bg: "#F0EEFB", fg: "#4B3B8F", ring: "#D6CFF0" },
  manual_review: { bg: "#FBF6E9", fg: "#7A5B12", ring: "#EAD9A8" },
  shortlisted: { bg: "#FBF3E2", fg: "#8A6A1F", ring: "#E7D2A1" }, // gold-leaning
  interview_invited: { bg: "#E9F4FB", fg: "#1F5A7A", ring: "#BFE0EE" },
  interview_booked: { bg: "#E6F2FA", fg: "#13577E", ring: "#B6DCEF" },
  interview_complete: { bg: "#EAF1FB", fg: "#244E86", ring: "#C2D5EF" },
  task_sent: { bg: "#F1F0FB", fg: "#473C86", ring: "#D5CFEF" },
  offer: { bg: "#EAF7EF", fg: "#1E6B40", ring: "#BFE6CD" },
  accepted: { bg: "#E7F6EC", fg: "#176437", ring: "#B2E3C2" },
  waitlisted: { bg: "#FBF4E9", fg: "#7C5A1B", ring: "#E9D6AE" },
  rejected: { bg: "#FBEDED", fg: "#8A2C2C", ring: "#EFC9C9" },
  withdrawn: { bg: "#F1F2F4", fg: "#5C6470", ring: "#D7DBE1" },
};

// Friendly prompts for the application questions (Sections 1/3/4/5/6) plus the
// historical renting-research keys (no longer collected, but kept legible for
// already-collected answers). These cover everything the candidate profile would
// otherwise show as a title-cased slug. Keys are candidate_answers question_keys
// (see screens.ts).
const APPLICATION_QUESTION_PROMPTS: Record<string, string> = {
  // Section 1
  course: "Course / field of study",
  year_of_study: "Current year of study",
  available_start_date: "Available start date",
  internship_duration: "Internship duration",
  // Section 3 — About you
  about_built_proud: "Something you've built, created, improved or are proud of",
  about_self_taught: "Something you've taught yourself in the last 12 months",
  about_outside_studies: "What you've been involved in outside studies or work",
  about_representative: "A project/achievement/community that best represents you",
  // Section 4 — Startup thinking
  startup_first_focus: "Startup with no customers: what you'd focus on first, and why",
  startup_common_mistake: "One mistake most startups make when launching products",
  startup_solved_undirected: "A time you solved a problem without being told exactly what to do",
  startup_why_earlystage: "Why you're interested in an early-stage startup",
  // Section 5 — Accqui
  accqui_attention: "Why you want to join Accqui",
  accqui_one_improvement: "One thing you'd improve about Accqui",
  accqui_renter_struggle: "What renters struggle with the most today",
  accqui_first_thing: "First thing you'd work on if you joined tomorrow",
  accqui_learning_goal: "What you want to learn from this internship",
  // Section 6 — Role-specific
  eng_wellbuilt_product: "A well-built product you've used recently, and why",
  eng_one_week_build: "One week to improve Accqui: what you'd build first",
  eng_github_project: "A GitHub / technical project you're proud of",
  ai_useful_product: "A genuinely useful AI product, and why",
  ai_automate_process: "One process at Accqui you'd automate",
  ai_built_with_llms: "Anything built with LLMs / agents / automation / ML",
  founding_handle_ambiguity: "How you handle ambiguity / incomplete requirements",
  founding_built_from_scratch: "A time you built something from scratch",
  design_proud_of: "A design you're proud of",
  design_exceptional_example: "A website/app with exceptional design, and why",
  design_first_improvement: "First design improvement you'd make to Accqui",
  carousel_concept: "A 3-slide carousel concept for a renter problem",
  content_linkedin_post: "A LinkedIn post introducing Accqui",
  script_reel: "A 30-second Instagram Reel script about renting",
  social_grow_ig: "How you'd grow Accqui's Instagram 0 → 1,000",
  video_idea: "A video idea to help renters relate to Accqui",
  ops_identify_inefficiencies: "Identifying inefficiencies in an unfamiliar process",
  strategy_trusted_brand: "Making Accqui a trusted brand across UK universities",
  community_build_engaged: "Building an engaged community around Accqui",
  ambassador_intro_campus: "Introducing Accqui to students on campus",
  research_worth_solving: "How you'd judge whether a problem is worth solving",
  research_methods: "Research methods to understand renters better",
  partnership_orgs_first: "Which organisations you'd approach first, and why",
  legal_tenant_challenge: "Biggest legal/policy challenge tenants face",
  // Final + post-submit
  intro_note: "Anything about you that wouldn't appear on a CV",
  // Renting research (historical answers, no longer collected)
  ever_rented: "Have you rented accommodation before?",
  most_frustrating_part: "What was the most frustrating part of renting?",
  issues_experienced: "Have you experienced any of these?",
  issue_story: "Please describe what happened.",
  wished_existed: "What do you wish existed that would have made renting easier?",
  ai_assistant_wish: "If you had an AI assistant helping you rent, what would you want it to do?",
  viewing_info_wanted: "What information did you wish you had before viewing?",
  property_matched_listing: "Did the property match the listing?",
  issues_after_moving: "Did you discover issues after moving in?",
  took_photos_videos: "Did you take photos or videos?",
  capture_tool: "What did you use?",
  storage_location: "Where were they stored?",
  needed_later: "Did you need them later?",
  easy_to_find: "Could you find them easily?",
  unfair_deduction: "Have you experienced an unfair deposit deduction?",
  deduction_reason: "What was the reason given?",
  had_evidence: "Did you have evidence?",
  challenge_successful: "Were you successful in challenging it?",
  one_problem_to_solve: "If Accqui could solve one renting problem for you, what would it be?",
};

// Flat lookup of question_key → prompt for every application question (plus the
// historical renting keys folded in above).
export const QUESTION_PROMPTS: Record<string, string> = {
  ...APPLICATION_QUESTION_PROMPTS,
};

// Turn a raw question_key into something legible even if it isn't in the
// research set (e.g. Step 2/3 keys we don't have prompt text for here).
export function humaniseQuestionKey(key: string): string {
  if (QUESTION_PROMPTS[key]) return QUESTION_PROMPTS[key];
  return key
    .replace(/^__/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// ── Interview outcomes ──────────────────────────────────────────────────────
// Mirrors the interview_outcome enum. Single source of truth for the admin
// interview controls and any outcome filtering.
export type InterviewOutcome = Database["public"]["Enums"]["interview_outcome"];

export const INTERVIEW_OUTCOMES: InterviewOutcome[] = [
  "pending",
  "passed",
  "failed",
  "no_show",
  "rescheduled",
  "cancelled",
];

export function isInterviewOutcome(value: string): value is InterviewOutcome {
  return (INTERVIEW_OUTCOMES as string[]).includes(value);
}

export const INTERVIEW_OUTCOME_LABELS: Record<InterviewOutcome, string> = {
  pending: "Pending",
  passed: "Passed",
  failed: "Didn't progress",
  no_show: "No show",
  rescheduled: "Rescheduled",
  cancelled: "Cancelled",
};

// Soft tints for outcome pills, in the same calm admin palette as STATUS_BADGE.
export const INTERVIEW_OUTCOME_BADGE: Record<InterviewOutcome, BadgeStyle> = {
  pending: { bg: "#FBF6E9", fg: "#7A5B12", ring: "#EAD9A8" },
  passed: { bg: "#EAF7EF", fg: "#1E6B40", ring: "#BFE6CD" },
  failed: { bg: "#FBEDED", fg: "#8A2C2C", ring: "#EFC9C9" },
  no_show: { bg: "#F1F2F4", fg: "#5C6470", ring: "#D7DBE1" },
  rescheduled: { bg: "#E9F4FB", fg: "#1F5A7A", ring: "#BFE0EE" },
  cancelled: { bg: "#F1F2F4", fg: "#5C6470", ring: "#D7DBE1" },
};

// Sub-score fields on candidate_scores, in display order, with labels.
export const SCORE_DIMENSIONS: { key: keyof CandidateScoreRow; label: string }[] = [
  { key: "mission_alignment", label: "Mission alignment" },
  { key: "ownership", label: "Ownership" },
  { key: "execution", label: "Execution" },
  { key: "creativity", label: "Creativity" },
  { key: "curiosity", label: "Curiosity" },
  { key: "communication", label: "Communication" },
  { key: "reliability", label: "Reliability" },
];

type CandidateScoreRow = Database["public"]["Tables"]["candidate_scores"]["Row"];
