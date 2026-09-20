import "server-only";

import type { QueryResultRow } from "pg";
import { isApplicationStatus } from "@/modules/talent/applications/domain/application-status";
import type { PlatformRepository } from "@/lib/platform/platform-repository";
import {
  adminShellRole,
  canonicalAdminApplicationsQuery,
  canonicalAdminShellActorId,
  AdminShellRepositoryError,
  type AdminApplicationsPage,
  type AdminApplicationsQuery,
  type AdminShellActor,
  type AdminDashboardApplication,
  type AdminDashboardSnapshot,
  type AdminShellProfile,
  type AdminShellReadRepository,
} from "./contract";

export const ADMIN_SHELL_PROFILE_SQL = `
SELECT
  profile.user_id::text,
  profile.role::text,
  profile.full_name,
  profile.email
FROM accqui_runtime.admin_shell_profile() AS profile;
`;

export const ADMIN_SHELL_PAUSED_TEMPLATE_KEYS_SQL = `
SELECT paused.template_key
FROM accqui_runtime.admin_shell_paused_template_keys() AS paused(template_key)
ORDER BY paused.template_key ASC;
`;

export const ADMIN_DASHBOARD_STATS_SQL = `
SELECT
  stats.total_count,
  stats.new_count,
  stats.shortlisted_count,
  stats.interview_count,
  stats.accepted_count
FROM accqui_runtime.admin_dashboard_stats() AS stats;
`;

export const ADMIN_DASHBOARD_RECENT_SQL = `
SELECT
  applicant.id::text,
  applicant.full_name,
  applicant.email,
  applicant.role_interests,
  applicant.status,
  applicant.submitted_at
FROM accqui_runtime.admin_dashboard_recent_applications() AS applicant;
`;

export const ADMIN_APPLICATIONS_COUNT_SQL = `
SELECT accqui_runtime.admin_applications_count($1::text, $2::text)::integer
  AS total_count;
`;

export const ADMIN_APPLICATIONS_PAGE_SQL = `
SELECT
  applicant.id::text,
  applicant.full_name,
  applicant.email,
  applicant.role_interests,
  applicant.status,
  applicant.submitted_at,
  applicant.total_score
FROM accqui_runtime.admin_applications_page(
  $1::text,
  $2::text,
  $3::text,
  $4::integer,
  $5::integer
) AS applicant;
`;

type ProfileRow = QueryResultRow & {
  user_id: string;
  role: string;
  full_name: string | null;
  email: string;
};

type PausedTemplateRow = QueryResultRow & { template_key: string };
type DashboardStatsRow = QueryResultRow & {
  total_count: number;
  new_count: number;
  shortlisted_count: number;
  interview_count: number;
  accepted_count: number;
};
type DashboardApplicationRow = QueryResultRow & {
  id: string;
  full_name: string;
  email: string;
  role_interests: string[] | null;
  status: string;
  submitted_at: Date | string | null;
};
type ApplicationsCountRow = QueryResultRow & { total_count: number };
type ApplicationsPageRow = DashboardApplicationRow & {
  total_score: number | null;
};

function dashboardApplication(
  row: DashboardApplicationRow,
): AdminDashboardApplication {
  if (!isApplicationStatus(row.status)) {
    throw new AdminShellRepositoryError("ADMIN_SHELL_TARGET_RESPONSE_INVALID");
  }
  let submittedAt: string | null = null;
  if (row.submitted_at !== null) {
    const date = row.submitted_at instanceof Date
      ? row.submitted_at
      : new Date(row.submitted_at);
    if (Number.isNaN(date.getTime())) {
      throw new AdminShellRepositoryError(
        "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
      );
    }
    submittedAt = date.toISOString();
  }
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    roleInterests: row.role_interests ?? [],
    status: row.status,
    submittedAt,
  };
}

function targetError(cause: unknown): AdminShellRepositoryError {
  return cause instanceof AdminShellRepositoryError
    ? cause
    : new AdminShellRepositoryError("ADMIN_SHELL_TARGET_READ_FAILED", cause);
}

export class CloudSqlAdminShellReadRepository
implements AdminShellReadRepository {
  constructor(private readonly platform: PlatformRepository) {}

  async getAdminProfile(
    actor: AdminShellActor,
  ): Promise<AdminShellProfile | null> {
    const userId = canonicalAdminShellActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const { rows } = await session.query<ProfileRow>(
          ADMIN_SHELL_PROFILE_SQL,
          [],
        );
        if (rows.length > 1) {
          throw new AdminShellRepositoryError(
            "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
          );
        }
        const row = rows[0];
        if (!row) return null;
        const role = adminShellRole(row.role);
        if (row.user_id !== userId || !role || !row.email) {
          throw new AdminShellRepositoryError(
            "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
          );
        }
        return {
          userId,
          role,
          fullName: row.full_name,
          email: row.email,
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async listPausedTemplateKeys(
    actor: AdminShellActor,
  ): Promise<readonly string[]> {
    const userId = canonicalAdminShellActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const { rows } = await session.query<PausedTemplateRow>(
          ADMIN_SHELL_PAUSED_TEMPLATE_KEYS_SQL,
          [],
        );
        if (rows.some((row) => !row.template_key)) {
          throw new AdminShellRepositoryError(
            "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
          );
        }
        return rows.map((row) => row.template_key);
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async getDashboardSnapshot(
    actor: AdminShellActor,
  ): Promise<AdminDashboardSnapshot> {
    const userId = canonicalAdminShellActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const [statsResult, recentResult] = await Promise.all([
          session.query<DashboardStatsRow>(ADMIN_DASHBOARD_STATS_SQL, []),
          session.query<DashboardApplicationRow>(
            ADMIN_DASHBOARD_RECENT_SQL,
            [],
          ),
        ]);
        if (statsResult.rows.length !== 1) {
          throw new AdminShellRepositoryError(
            "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
          );
        }
        const stats = statsResult.rows[0];
        if (
          !stats ||
          [
            stats.total_count,
            stats.new_count,
            stats.shortlisted_count,
            stats.interview_count,
            stats.accepted_count,
          ].some((value) => !Number.isInteger(value) || value < 0) ||
          recentResult.rows.length > 10
        ) {
          throw new AdminShellRepositoryError(
            "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
          );
        }
        return {
          stats: {
            total: stats.total_count,
            new: stats.new_count,
            shortlisted: stats.shortlisted_count,
            interview: stats.interview_count,
            accepted: stats.accepted_count,
          },
          recentApplications: recentResult.rows.map(dashboardApplication),
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async listApplications(
    actor: AdminShellActor,
    unsafeQuery: AdminApplicationsQuery,
  ): Promise<AdminApplicationsPage> {
    const userId = canonicalAdminShellActorId(actor);
    const query = canonicalAdminApplicationsQuery(unsafeQuery);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const [countResult, pageResult] = await Promise.all([
          session.query<ApplicationsCountRow>(ADMIN_APPLICATIONS_COUNT_SQL, [
            query.search ?? null,
            query.status ?? null,
          ]),
          session.query<ApplicationsPageRow>(ADMIN_APPLICATIONS_PAGE_SQL, [
            query.search ?? null,
            query.status ?? null,
            query.sort,
            query.limit,
            query.offset,
          ]),
        ]);
        const total = countResult.rows[0]?.total_count;
        if (
          countResult.rows.length !== 1 ||
          !Number.isInteger(total) ||
          total < 0 ||
          pageResult.rows.length > query.limit ||
          pageResult.rows.some((row) =>
            row.total_score !== null &&
            (!Number.isInteger(row.total_score) ||
              row.total_score < 0 ||
              row.total_score > 100)
          )
        ) {
          throw new AdminShellRepositoryError(
            "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
          );
        }
        return {
          total,
          applications: pageResult.rows.map((row) => ({
            ...dashboardApplication(row),
            score: row.total_score,
          })),
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }
}
