import "server-only";

import type { ApplicationStatus } from "@/modules/talent/applications/domain/application-status";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export type PortalActor = Readonly<{ userId: string }>;
export type PortalAdminRole = "admin" | "super_admin" | null;

export type PortalAccountProfile = Readonly<{
  fullName: string | null;
  email: string;
  role: PortalAdminRole;
}>;

export type PortalApplication = Readonly<{
  id: string;
  fullName: string;
  roleInterests: readonly string[];
  status: ApplicationStatus;
  submittedAt: string | null;
  createdAt: string;
  draft: boolean;
  emailVerifiedAt: string | null;
  updatedAt: string;
}>;

export type PortalInterview = Readonly<{
  id: string;
  scheduledAt: string | null;
  meetingUrl: string | null;
  durationMinutes: number | null;
}>;

export type PortalDraftProgress = Readonly<{
  applicantId: string;
  furthestStep: number;
  answersFilled: number;
  cvUploaded: boolean;
  lastSavedAt: string | null;
}>;

export type PortalHomeSnapshot = Readonly<{
  account: PortalAccountProfile | null;
  applications: readonly PortalApplication[];
  latestInterview: PortalInterview | null;
  draftProgress: PortalDraftProgress | null;
}>;

export type PortalFeedbackReport = Readonly<{
  id: string;
  role_applied_for: string | null;
  thank_you_message: string | null;
  what_went_well: string[];
  strengths: string[];
  improvement_areas: string[];
  role_specific_feedback: string | null;
  communication_feedback: string | null;
  suggested_next_steps: string[];
  recommended_learning_areas: string[];
  recommended_resources: string[];
  future_fit_note: string | null;
  encouragement: string | null;
  sent_at: string | null;
}>;

export type PortalFeedbackSnapshot = Readonly<{
  account: PortalAccountProfile | null;
  reports: readonly PortalFeedbackReport[];
}>;

export type PortalDataRightsSnapshot = Readonly<{
  account: PortalAccountProfile | null;
  applicantName: string | null;
  deletionRequestedAt: string | null;
  exportRequestedAt: string | null;
}>;

export interface AccountPortalReadRepository {
  getOwnProfile(actor: PortalActor): Promise<PortalAccountProfile | null>;
  getHome(actor: PortalActor): Promise<PortalHomeSnapshot>;
  getFeedback(actor: PortalActor): Promise<PortalFeedbackSnapshot>;
  getDataRights(actor: PortalActor): Promise<PortalDataRightsSnapshot>;
}

export type PortalRepositoryErrorCode =
  | "PORTAL_ACTOR_INVALID"
  | "PORTAL_SOURCE_READ_FAILED"
  | "PORTAL_TARGET_READ_FAILED"
  | "PORTAL_TARGET_RESPONSE_INVALID"
  | "PORTAL_SHADOW_CONFIGURATION_INVALID";

export class PortalRepositoryError extends Error {
  constructor(
    readonly code: PortalRepositoryErrorCode,
    cause?: unknown,
  ) {
    super("The account portal repository operation failed.", { cause });
    this.name = "PortalRepositoryError";
  }
}

export function canonicalPortalActorId(actor: PortalActor): string {
  const userId = actor.userId.trim().toLowerCase();
  if (!UUID_PATTERN.test(userId) || userId === NIL_UUID) {
    throw new PortalRepositoryError("PORTAL_ACTOR_INVALID");
  }
  return userId;
}
