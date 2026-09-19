import "server-only";

import type { PlatformRepository } from "@/lib/platform/platform-repository";
import {
  canonicalPortalActorId,
  PortalRepositoryError,
  type AccountPortalReadRepository,
  type PortalActor,
  type PortalDraftProgress,
  type PortalFeedbackSnapshot,
  type PortalHomeSnapshot,
  type PortalInterview,
} from "./contract";
import {
  mapApplications,
  mapDataRights,
  mapFeedback,
  mapProfile,
  optionalTimestamp,
  type ApplicationRow,
  type DataRightsApplicantRow,
  type FeedbackRow,
  type ProfileRow,
} from "./mappers";

export const PORTAL_PROFILE_SQL = `
SELECT profile.full_name, profile.email, profile.role::text AS role
FROM public.profiles AS profile
WHERE profile.id = app_identity.current_user_id()
LIMIT 1;
`;

export const PORTAL_APPLICATIONS_SQL = `
SELECT
  applicant.id,
  applicant.full_name,
  applicant.role_interests,
  applicant.status::text AS status,
  applicant.submitted_at,
  applicant.created_at,
  applicant.draft,
  applicant.email_verified_at,
  applicant.updated_at
FROM public.applicants AS applicant
WHERE applicant.user_id = app_identity.current_user_id()
ORDER BY
  applicant.submitted_at DESC NULLS LAST,
  applicant.created_at DESC,
  applicant.id ASC;
`;

export const PORTAL_LATEST_INTERVIEW_SQL = `
SELECT interview.id, interview.scheduled_at, interview.meeting_url, interview.duration_minutes
FROM public.interviews AS interview
WHERE interview.applicant_id = $1::uuid
ORDER BY interview.scheduled_at DESC NULLS LAST, interview.id ASC
LIMIT 1;
`;

export const PORTAL_DRAFT_ANSWERS_SQL = `
SELECT answer.step, answer.updated_at
FROM public.candidate_answers AS answer
WHERE answer.applicant_id = $1::uuid
ORDER BY answer.question_key ASC;
`;

export const PORTAL_DRAFT_CV_COUNT_SQL = `
SELECT pg_catalog.count(*)::integer AS cv_count
FROM public.uploads AS upload
WHERE upload.applicant_id = $1::uuid
  AND upload.kind::text = 'cv';
`;

export const PORTAL_FEEDBACK_SQL = `
SELECT
  report.id,
  report.role_applied_for,
  report.thank_you_message,
  report.what_went_well,
  report.strengths,
  report.improvement_areas,
  report.role_specific_feedback,
  report.communication_feedback,
  report.suggested_next_steps,
  report.recommended_learning_areas,
  report.recommended_resources,
  report.future_fit_note,
  report.encouragement,
  report.sent_at
FROM public.candidate_feedback_reports AS report
WHERE report.feedback_status = 'sent'
ORDER BY report.sent_at DESC NULLS LAST, report.id ASC;
`;

export const PORTAL_DATA_RIGHTS_SQL = `
SELECT
  applicant.full_name,
  applicant.data_deletion_requested_at,
  applicant.data_export_requested_at,
  applicant.created_at
FROM public.applicants AS applicant
WHERE applicant.user_id = app_identity.current_user_id()
ORDER BY applicant.created_at DESC, applicant.id ASC;
`;

type InterviewRow = {
  id: string;
  scheduled_at: Date | string | null;
  meeting_url: string | null;
  duration_minutes: number | null;
};

type DraftAnswerRow = {
  step: number;
  updated_at: Date | string;
};

function targetError(cause: unknown): PortalRepositoryError {
  return cause instanceof PortalRepositoryError
    ? cause
    : new PortalRepositoryError("PORTAL_TARGET_READ_FAILED", cause);
}

function singleOrNull<Row>(rows: readonly Row[]): Row | null {
  if (rows.length > 1) {
    throw new PortalRepositoryError("PORTAL_TARGET_RESPONSE_INVALID");
  }
  return rows[0] ?? null;
}

function mapInterview(row: InterviewRow | null): PortalInterview | null {
  if (!row) return null;
  return {
    id: row.id,
    scheduledAt: optionalTimestamp(row.scheduled_at),
    meetingUrl: row.meeting_url,
    durationMinutes: row.duration_minutes,
  };
}

/** Read-only adapter. It deliberately has no mutation method or SQL statement. */
export class CloudSqlAccountPortalReadRepository
implements AccountPortalReadRepository {
  constructor(private readonly platform: PlatformRepository) {}

  async getOwnProfile(actor: PortalActor) {
    const userId = canonicalPortalActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const { rows } = await session.query<ProfileRow>(PORTAL_PROFILE_SQL, []);
        return mapProfile(singleOrNull(rows));
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async getHome(actor: PortalActor): Promise<PortalHomeSnapshot> {
    const userId = canonicalPortalActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const [profileResult, applicationsResult] = await Promise.all([
          session.query<ProfileRow>(PORTAL_PROFILE_SQL, []),
          session.query<ApplicationRow>(PORTAL_APPLICATIONS_SQL, []),
        ]);
        const account = mapProfile(singleOrNull(profileResult.rows));
        const applications = mapApplications(applicationsResult.rows);
        const submitted = applications.find((application) => !application.draft);
        const draft = applications.find((application) => application.draft);

        const interviewPromise = submitted
          ? session.query<InterviewRow>(PORTAL_LATEST_INTERVIEW_SQL, [submitted.id])
          : Promise.resolve({ rows: [] as InterviewRow[] });
        const answersPromise = draft
          ? session.query<DraftAnswerRow>(PORTAL_DRAFT_ANSWERS_SQL, [draft.id])
          : Promise.resolve({ rows: [] as DraftAnswerRow[] });
        const cvPromise = draft
          ? session.query<{ cv_count: number }>(PORTAL_DRAFT_CV_COUNT_SQL, [draft.id])
          : Promise.resolve({ rows: [] as Array<{ cv_count: number }> });
        const [interviewResult, answersResult, cvResult] = await Promise.all([
          interviewPromise,
          answersPromise,
          cvPromise,
        ]);

        let draftProgress: PortalDraftProgress | null = null;
        if (draft) {
          let furthestStep = 1;
          let latestAnswerAt: string | null = null;
          for (const answer of answersResult.rows) {
            if (!Number.isSafeInteger(answer.step) || answer.step < 0) {
              throw new PortalRepositoryError("PORTAL_TARGET_RESPONSE_INVALID");
            }
            furthestStep = Math.max(furthestStep, answer.step);
            const updatedAt = optionalTimestamp(answer.updated_at);
            if (updatedAt && (!latestAnswerAt || updatedAt > latestAnswerAt)) {
              latestAnswerAt = updatedAt;
            }
          }
          const cvRow = singleOrNull(cvResult.rows);
          const cvCount = cvRow?.cv_count ?? 0;
          if (!Number.isSafeInteger(cvCount) || cvCount < 0) {
            throw new PortalRepositoryError("PORTAL_TARGET_RESPONSE_INVALID");
          }
          draftProgress = {
            applicantId: draft.id,
            furthestStep,
            answersFilled: answersResult.rows.length,
            cvUploaded: cvCount > 0,
            lastSavedAt:
              latestAnswerAt && latestAnswerAt > draft.updatedAt
                ? latestAnswerAt
                : draft.updatedAt,
          };
        }

        return {
          account,
          applications,
          latestInterview: mapInterview(singleOrNull(interviewResult.rows)),
          draftProgress,
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async getFeedback(actor: PortalActor): Promise<PortalFeedbackSnapshot> {
    const userId = canonicalPortalActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const [profileResult, reportsResult] = await Promise.all([
          session.query<ProfileRow>(PORTAL_PROFILE_SQL, []),
          session.query<FeedbackRow>(PORTAL_FEEDBACK_SQL, []),
        ]);
        return {
          account: mapProfile(singleOrNull(profileResult.rows)),
          reports: mapFeedback(reportsResult.rows),
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async getDataRights(actor: PortalActor) {
    const userId = canonicalPortalActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const [profileResult, applicantsResult] = await Promise.all([
          session.query<ProfileRow>(PORTAL_PROFILE_SQL, []),
          session.query<DataRightsApplicantRow>(PORTAL_DATA_RIGHTS_SQL, []),
        ]);
        return mapDataRights(
          mapProfile(singleOrNull(profileResult.rows)),
          applicantsResult.rows,
        );
      });
    } catch (error) {
      throw targetError(error);
    }
  }
}
