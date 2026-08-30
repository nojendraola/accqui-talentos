export interface InterviewDetailsDraft {
  scheduledAt?: string | null;
  meetingUrl?: string | null;
}

export interface NormalizedInterviewDetails {
  scheduledAt: string | null;
  meetingUrl: string | null;
}

export type NormalizeInterviewDetailsResult =
  | { ok: true; details: NormalizedInterviewDetails }
  | { ok: false; error: string };

/** Convert admin form values into the canonical values stored for a booking. */
export function normalizeInterviewDetails(
  draft: InterviewDetailsDraft,
): NormalizeInterviewDetailsResult {
  const rawScheduledAt = (draft.scheduledAt ?? "").trim();
  let scheduledAt: string | null = null;

  if (rawScheduledAt) {
    const date = new Date(rawScheduledAt);
    if (Number.isNaN(date.getTime())) {
      return { ok: false, error: "That date and time doesn't look right." };
    }
    scheduledAt = date.toISOString();
  }

  const rawMeetingUrl = (draft.meetingUrl ?? "").trim();
  return {
    ok: true,
    details: {
      scheduledAt,
      meetingUrl: rawMeetingUrl.length > 0 ? rawMeetingUrl : null,
    },
  };
}

/** A confirmation is sent only for a real booked time whose time or link changed. */
export function shouldNotifyInterviewConfirmation(
  current: NormalizedInterviewDetails,
  next: NormalizedInterviewDetails,
): boolean {
  return Boolean(
    next.scheduledAt &&
      (next.scheduledAt !== current.scheduledAt ||
        next.meetingUrl !== current.meetingUrl),
  );
}
