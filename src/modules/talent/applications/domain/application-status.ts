/** Application pipeline states, independent of the generated database client. */
export const APPLICATION_STATUSES = [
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
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export function isApplicationStatus(value: string): value is ApplicationStatus {
  return (APPLICATION_STATUSES as readonly string[]).includes(value);
}

export type ApplicationDecisionEmailKind = "not_selected" | "waitlisted";

const STATUS_NOTIFICATION: Partial<Record<ApplicationStatus, string>> = {
  shortlisted: "Good news: you've been shortlisted.",
  interview_invited: "We'd like to interview you. Details inside.",
  interview_booked: "Your interview is booked.",
  offer: "There's an offer waiting for you.",
  accepted: "Welcome aboard. You're in.",
  waitlisted: "An update on your application.",
  rejected: "An update on your application.",
};

const FORWARD_EMAIL_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  "shortlisted",
  "offer",
  "accepted",
]);

const NEVER_AUTO_ADVANCE: ReadonlySet<ApplicationStatus> = new Set([
  "waitlisted",
  "rejected",
  "withdrawn",
]);

export function notificationForStatus(status: ApplicationStatus): string | null {
  return STATUS_NOTIFICATION[status] ?? null;
}

export function decisionEmailKindForStatus(
  status: ApplicationStatus,
): ApplicationDecisionEmailKind | null {
  if (status === "rejected") return "not_selected";
  if (status === "waitlisted") return "waitlisted";
  return null;
}

export function sendsForwardStatusEmail(status: ApplicationStatus): boolean {
  return FORWARD_EMAIL_STATUSES.has(status);
}

/** Whether an automatic workflow may move `current` forward to `target`. */
export function shouldAutoAdvanceApplicationStatus(
  current: ApplicationStatus,
  target: ApplicationStatus,
): boolean {
  if (NEVER_AUTO_ADVANCE.has(current)) return false;
  return APPLICATION_STATUSES.indexOf(target) > APPLICATION_STATUSES.indexOf(current);
}
