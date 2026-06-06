// Shared helpers for the admin dashboard: human labels and badge colours for
// the application_status enum, plus a resolver from candidate_answers
// question_key → the original prompt text (so admins read questions, not keys).
import type { Database } from "@/lib/supabase/types";
import { RESEARCH_SECTIONS } from "@/lib/constants/research-questions";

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

// Build a flat lookup of question_key → prompt from the research sections so
// the candidate profile can render readable questions for steps 4–6.
export const QUESTION_PROMPTS: Record<string, string> = Object.fromEntries(
  RESEARCH_SECTIONS.flatMap((section) =>
    section.questions.map((q) => [q.key, q.prompt]),
  ),
);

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
