import "server-only";

import { isApplicationStatus } from "@/modules/talent/applications/domain/application-status";
import {
  PortalRepositoryError,
  type PortalAccountProfile,
  type PortalAdminRole,
  type PortalApplication,
  type PortalDataRightsSnapshot,
  type PortalFeedbackReport,
} from "./contract";

export type ProfileRow = {
  full_name: string | null;
  email: string;
  role: string;
};

export type ApplicationRow = {
  id: string;
  full_name: string;
  role_interests: string[] | null;
  status: string;
  submitted_at: Date | string | null;
  created_at: Date | string;
  draft: boolean;
  email_verified_at: Date | string | null;
  updated_at: Date | string;
};

export type FeedbackRow = {
  id: string;
  role_applied_for: string | null;
  thank_you_message: string | null;
  what_went_well: unknown;
  strengths: unknown;
  improvement_areas: unknown;
  role_specific_feedback: string | null;
  communication_feedback: string | null;
  suggested_next_steps: unknown;
  recommended_learning_areas: unknown;
  recommended_resources: unknown;
  future_fit_note: string | null;
  encouragement: string | null;
  sent_at: Date | string | null;
};

export type DataRightsApplicantRow = {
  full_name: string;
  data_deletion_requested_at: Date | string | null;
  data_export_requested_at: Date | string | null;
  created_at: Date | string;
};

export function timestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new PortalRepositoryError("PORTAL_TARGET_RESPONSE_INVALID");
  }
  return date.toISOString();
}

export function optionalTimestamp(value: Date | string | null): string | null {
  return value === null ? null : timestamp(value);
}

function adminRole(value: string): PortalAdminRole {
  if (value === "admin" || value === "super_admin") return value;
  return null;
}

export function mapProfile(row: ProfileRow | null): PortalAccountProfile | null {
  if (!row) return null;
  return {
    fullName: row.full_name,
    email: row.email,
    role: adminRole(row.role),
  };
}

export function mapApplications(rows: readonly ApplicationRow[]): PortalApplication[] {
  const applications = rows.map((row) => {
    if (!isApplicationStatus(row.status)) {
      throw new PortalRepositoryError("PORTAL_TARGET_RESPONSE_INVALID");
    }
    return {
      id: row.id,
      fullName: row.full_name,
      roleInterests: row.role_interests ?? [],
      status: row.status,
      submittedAt: optionalTimestamp(row.submitted_at),
      createdAt: timestamp(row.created_at),
      draft: row.draft,
      emailVerifiedAt: optionalTimestamp(row.email_verified_at),
      updatedAt: timestamp(row.updated_at),
    } satisfies PortalApplication;
  });

  return applications.sort((left, right) => {
    const submitted = (right.submittedAt ?? "").localeCompare(
      left.submittedAt ?? "",
    );
    if (submitted !== 0) return submitted;
    const created = right.createdAt.localeCompare(left.createdAt);
    if (created !== 0) return created;
    return left.id.localeCompare(right.id);
  });
}

function strings(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : String(item).trim()))
      .filter(Boolean);
  }
  return typeof value === "string" && value.trim() ? [value.trim()] : [];
}

export function mapFeedback(rows: readonly FeedbackRow[]): PortalFeedbackReport[] {
  return rows.map((row) => ({
    id: row.id,
    role_applied_for: row.role_applied_for,
    thank_you_message: row.thank_you_message,
    what_went_well: strings(row.what_went_well),
    strengths: strings(row.strengths),
    improvement_areas: strings(row.improvement_areas),
    role_specific_feedback: row.role_specific_feedback,
    communication_feedback: row.communication_feedback,
    suggested_next_steps: strings(row.suggested_next_steps),
    recommended_learning_areas: strings(row.recommended_learning_areas),
    recommended_resources: strings(row.recommended_resources),
    future_fit_note: row.future_fit_note,
    encouragement: row.encouragement,
    sent_at: optionalTimestamp(row.sent_at),
  }));
}

export function mapDataRights(
  account: PortalAccountProfile | null,
  rows: readonly DataRightsApplicantRow[],
): PortalDataRightsSnapshot {
  let applicantName: string | null = null;
  let deletionRequestedAt: string | null = null;
  let exportRequestedAt: string | null = null;

  for (const row of rows) {
    applicantName ??= row.full_name || null;
    const deletion = optionalTimestamp(row.data_deletion_requested_at);
    const exported = optionalTimestamp(row.data_export_requested_at);
    if (deletion && (!deletionRequestedAt || deletion > deletionRequestedAt)) {
      deletionRequestedAt = deletion;
    }
    if (exported && (!exportRequestedAt || exported > exportRequestedAt)) {
      exportRequestedAt = exported;
    }
  }

  return { account, applicantName, deletionRequestedAt, exportRequestedAt };
}
