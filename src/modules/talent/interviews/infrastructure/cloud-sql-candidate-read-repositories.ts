import "server-only";

import type {
  CandidateBookingPageData,
  CandidateBookingPageRepository,
} from "../application/load-candidate-booking-page";
import type {
  CandidateCalendarInterviewSnapshot,
  CandidateCalendarRepository,
} from "../application/load-candidate-interview-calendar";
import type { CandidateCapabilityContext } from "./candidate-capability-context";
import { CandidateInterviewReadError } from "./candidate-read-contract";

export const CANDIDATE_BOOKING_PAGE_SQL = `
SELECT
  interview.scheduled_at,
  interview.meeting_url,
  interview.duration_minutes,
  interview.applicant_id,
  interview.offered_slots,
  interview.interview_recording_consent,
  interview.interview_transcript_consent,
  interview.feedback_processing_consent,
  applicant.full_name,
  applicant.role_interests
FROM public.interviews AS interview
LEFT JOIN public.applicants AS applicant
  ON applicant.id = interview.applicant_id
WHERE interview.id = app_identity.current_candidate_booking_token()
LIMIT 2;
`;

export const CANDIDATE_CALENDAR_SQL = `
SELECT interview.scheduled_at, interview.duration_minutes, interview.meeting_url
FROM public.interviews AS interview
WHERE interview.id = app_identity.current_candidate_booking_token()
LIMIT 2;
`;

type BookingPageRow = {
  scheduled_at: Date | string | null;
  meeting_url: string | null;
  duration_minutes: number | null;
  applicant_id: string;
  offered_slots: unknown;
  interview_recording_consent: boolean;
  interview_transcript_consent: boolean;
  feedback_processing_consent: boolean;
  full_name: string | null;
  role_interests: string[] | null;
};

type CalendarRow = {
  scheduled_at: Date | string | null;
  duration_minutes: number | null;
  meeting_url: string | null;
};

function timestamp(value: Date | string | null): string | null {
  if (value === null) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new CandidateInterviewReadError(
      "CANDIDATE_READ_TARGET_RESPONSE_INVALID",
    );
  }
  return parsed.toISOString();
}

function oneOrNull<Row>(rows: readonly Row[]): Row | null {
  if (rows.length > 1) {
    throw new CandidateInterviewReadError(
      "CANDIDATE_READ_TARGET_RESPONSE_INVALID",
    );
  }
  return rows[0] ?? null;
}

function mapBookingPage(row: BookingPageRow | null): CandidateBookingPageData | null {
  if (!row) return null;
  if (
    typeof row.applicant_id !== "string" ||
    (row.full_name !== null && typeof row.full_name !== "string") ||
    (row.role_interests !== null &&
      (!Array.isArray(row.role_interests) ||
        row.role_interests.some((role) => typeof role !== "string"))) ||
    typeof row.interview_recording_consent !== "boolean" ||
    typeof row.interview_transcript_consent !== "boolean" ||
    typeof row.feedback_processing_consent !== "boolean" ||
    (row.duration_minutes !== null &&
      (!Number.isSafeInteger(row.duration_minutes) || row.duration_minutes <= 0))
  ) {
    throw new CandidateInterviewReadError(
      "CANDIDATE_READ_TARGET_RESPONSE_INVALID",
    );
  }
  return {
    interview: {
      scheduledAt: timestamp(row.scheduled_at),
      meetingUrl: row.meeting_url,
      durationMinutes: row.duration_minutes,
      applicantId: row.applicant_id,
      offeredSlots: row.offered_slots,
      recordingConsent: row.interview_recording_consent,
      transcriptConsent: row.interview_transcript_consent,
      feedbackProcessingConsent: row.feedback_processing_consent,
    },
    applicant:
      row.full_name === null || row.role_interests === null
        ? null
        : { fullName: row.full_name, roleInterests: row.role_interests },
  };
}

export class CloudSqlCandidateBookingPageRepository
implements CandidateBookingPageRepository {
  constructor(private readonly context: CandidateCapabilityContext) {}

  async findBookingPage(capability: string): Promise<CandidateBookingPageData | null> {
    return this.context.withCapability(capability, async (session) => {
      const { rows } = await session.query<BookingPageRow>(
        CANDIDATE_BOOKING_PAGE_SQL,
        [],
      );
      return mapBookingPage(oneOrNull(rows));
    });
  }
}

export class CloudSqlCandidateCalendarRepository
implements CandidateCalendarRepository {
  constructor(private readonly context: CandidateCapabilityContext) {}

  async findInterview(
    capability: string,
  ): Promise<CandidateCalendarInterviewSnapshot | null> {
    return this.context.withCapability(capability, async (session) => {
      const { rows } = await session.query<CalendarRow>(CANDIDATE_CALENDAR_SQL, []);
      const row = oneOrNull(rows);
      if (!row) return null;
      if (
        (row.duration_minutes !== null &&
          (!Number.isSafeInteger(row.duration_minutes) || row.duration_minutes <= 0)) ||
        (row.meeting_url !== null && typeof row.meeting_url !== "string")
      ) {
        throw new CandidateInterviewReadError(
          "CANDIDATE_READ_TARGET_RESPONSE_INVALID",
        );
      }
      return {
        scheduledAt: timestamp(row.scheduled_at),
        durationMinutes: row.duration_minutes,
        meetingUrl: row.meeting_url,
      };
    });
  }
}
