import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  canonicalPortalActorId,
  PortalRepositoryError,
  type AccountPortalReadRepository,
  type PortalActor,
  type PortalDraftProgress,
  type PortalFeedbackSnapshot,
  type PortalHomeSnapshot,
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

const PROFILE_COLUMNS = "full_name,email,role" as const;
const APPLICATION_COLUMNS =
  "id,full_name,role_interests,status,submitted_at,created_at,draft,email_verified_at,updated_at" as const;
const FEEDBACK_COLUMNS =
  "id,role_applied_for,thank_you_message,what_went_well,strengths,improvement_areas,role_specific_feedback,communication_feedback,suggested_next_steps,recommended_learning_areas,recommended_resources,future_fit_note,encouragement,sent_at" as const;

function sourceError(cause: unknown): PortalRepositoryError {
  return cause instanceof PortalRepositoryError
    ? cause
    : new PortalRepositoryError("PORTAL_SOURCE_READ_FAILED", cause);
}

export class SupabaseAccountPortalReadRepository
implements AccountPortalReadRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async getOwnProfile(actor: PortalActor) {
    const userId = canonicalPortalActorId(actor);
    try {
      const { data, error } = await this.db
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return mapProfile(data as ProfileRow | null);
    } catch (error) {
      throw sourceError(error);
    }
  }

  async getHome(actor: PortalActor): Promise<PortalHomeSnapshot> {
    const userId = canonicalPortalActorId(actor);
    try {
      const [profileResult, applicationsResult] = await Promise.all([
        this.db
          .from("profiles")
          .select(PROFILE_COLUMNS)
          .eq("id", userId)
          .maybeSingle(),
        this.db
          .from("applicants")
          .select(APPLICATION_COLUMNS)
          .eq("user_id", userId),
      ]);
      if (profileResult.error) throw profileResult.error;
      if (applicationsResult.error) throw applicationsResult.error;

      const account = mapProfile(profileResult.data as ProfileRow | null);
      const applications = mapApplications(
        (applicationsResult.data ?? []) as ApplicationRow[],
      );
      const submitted = applications.find((application) => !application.draft);
      const draft = applications.find((application) => application.draft);

      const interviewPromise = submitted
        ? this.db
            .from("interviews")
            .select("id,scheduled_at,meeting_url,duration_minutes")
            .eq("applicant_id", submitted.id)
            .order("scheduled_at", { ascending: false, nullsFirst: false })
            .limit(1)
        : Promise.resolve({ data: [], error: null });
      const answersPromise = draft
        ? this.db
            .from("candidate_answers")
            .select("step,updated_at")
            .eq("applicant_id", draft.id)
        : Promise.resolve({ data: [], error: null });
      const cvPromise = draft
        ? this.db
            .from("uploads")
            .select("id", { count: "exact", head: true })
            .eq("applicant_id", draft.id)
            .eq("kind", "cv")
        : Promise.resolve({ data: null, count: 0, error: null });

      const [interviewResult, answersResult, cvResult] = await Promise.all([
        interviewPromise,
        answersPromise,
        cvPromise,
      ]);
      if (interviewResult.error) throw interviewResult.error;
      if (answersResult.error) throw answersResult.error;
      if (cvResult.error) throw cvResult.error;

      const interviewRow = interviewResult.data?.[0] ?? null;
      const latestInterview = interviewRow
        ? {
            id: interviewRow.id,
            scheduledAt: optionalTimestamp(interviewRow.scheduled_at),
            meetingUrl: interviewRow.meeting_url,
            durationMinutes: interviewRow.duration_minutes,
          }
        : null;

      let draftProgress: PortalDraftProgress | null = null;
      if (draft) {
        let furthestStep = 1;
        let latestAnswerAt: string | null = null;
        for (const answer of answersResult.data ?? []) {
          if (typeof answer.step === "number") {
            furthestStep = Math.max(furthestStep, answer.step);
          }
          const updatedAt = optionalTimestamp(answer.updated_at);
          if (updatedAt && (!latestAnswerAt || updatedAt > latestAnswerAt)) {
            latestAnswerAt = updatedAt;
          }
        }
        draftProgress = {
          applicantId: draft.id,
          furthestStep,
          answersFilled: answersResult.data?.length ?? 0,
          cvUploaded: (cvResult.count ?? 0) > 0,
          lastSavedAt:
            latestAnswerAt && latestAnswerAt > draft.updatedAt
              ? latestAnswerAt
              : draft.updatedAt,
        };
      }

      return { account, applications, latestInterview, draftProgress };
    } catch (error) {
      throw sourceError(error);
    }
  }

  async getFeedback(actor: PortalActor): Promise<PortalFeedbackSnapshot> {
    const userId = canonicalPortalActorId(actor);
    try {
      const [profileResult, applicationsResult] = await Promise.all([
        this.db
          .from("profiles")
          .select(PROFILE_COLUMNS)
          .eq("id", userId)
          .maybeSingle(),
        this.db.from("applicants").select("id").eq("user_id", userId),
      ]);
      if (profileResult.error) throw profileResult.error;
      if (applicationsResult.error) throw applicationsResult.error;

      const applicantIds = (applicationsResult.data ?? []).map((row) => row.id);
      const reportsResult = applicantIds.length
        ? await this.db
            .from("candidate_feedback_reports")
            .select(FEEDBACK_COLUMNS)
            .in("applicant_id", applicantIds)
            .eq("feedback_status", "sent")
            .order("sent_at", { ascending: false })
        : { data: [], error: null };
      if (reportsResult.error) throw reportsResult.error;

      return {
        account: mapProfile(profileResult.data as ProfileRow | null),
        reports: mapFeedback((reportsResult.data ?? []) as FeedbackRow[]),
      };
    } catch (error) {
      throw sourceError(error);
    }
  }

  async getDataRights(actor: PortalActor) {
    const userId = canonicalPortalActorId(actor);
    try {
      const [profileResult, applicationsResult] = await Promise.all([
        this.db
          .from("profiles")
          .select(PROFILE_COLUMNS)
          .eq("id", userId)
          .maybeSingle(),
        this.db
          .from("applicants")
          .select(
            "full_name,data_deletion_requested_at,data_export_requested_at,created_at",
          )
          .eq("user_id", userId)
          .order("created_at", { ascending: false }),
      ]);
      if (profileResult.error) throw profileResult.error;
      if (applicationsResult.error) throw applicationsResult.error;
      return mapDataRights(
        mapProfile(profileResult.data as ProfileRow | null),
        (applicationsResult.data ?? []) as DataRightsApplicantRow[],
      );
    } catch (error) {
      throw sourceError(error);
    }
  }
}
