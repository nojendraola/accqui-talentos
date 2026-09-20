import "server-only";

import {
  isApplicationStatus,
  type ApplicationStatus,
} from "@/modules/talent/applications/domain/application-status";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export type AdminShellRole = "admin" | "super_admin";

export type AdminShellActor = Readonly<{
  /** UID obtained only after server-side browser identity verification. */
  userId: string;
}>;

export type AdminShellProfile = Readonly<{
  userId: string;
  role: AdminShellRole;
  fullName: string | null;
  email: string;
}>;

export type AdminDashboardStats = Readonly<{
  total: number;
  new: number;
  shortlisted: number;
  interview: number;
  accepted: number;
}>;

export type AdminDashboardApplication = Readonly<{
  id: string;
  fullName: string;
  email: string;
  roleInterests: readonly string[];
  status: ApplicationStatus;
  submittedAt: string | null;
}>;

export type AdminDashboardSnapshot = Readonly<{
  stats: AdminDashboardStats;
  recentApplications: readonly AdminDashboardApplication[];
}>;

export type AdminApplicationsSort = "submitted" | "score";

export type AdminApplicationsQuery = Readonly<{
  status?: ApplicationStatus;
  search?: string;
  sort: AdminApplicationsSort;
  offset: number;
  limit: number;
}>;

export type AdminApplicationsRow = AdminDashboardApplication & Readonly<{
  score: number | null;
}>;

export type AdminApplicationsPage = Readonly<{
  total: number;
  applications: readonly AdminApplicationsRow[];
}>;

export interface AdminShellReadRepository {
  /** Returns null for a valid identity that does not hold an admin role. */
  getAdminProfile(actor: AdminShellActor): Promise<AdminShellProfile | null>;

  /**
   * Lists disabled template keys only after independently proving the same
   * actor still holds an admin role.
   */
  listPausedTemplateKeys(actor: AdminShellActor): Promise<readonly string[]>;

  /** Returns the global pipeline overview only for a currently verified admin. */
  getDashboardSnapshot(actor: AdminShellActor): Promise<AdminDashboardSnapshot>;

  /** Returns one filtered pipeline page only for a currently verified admin. */
  listApplications(
    actor: AdminShellActor,
    query: AdminApplicationsQuery,
  ): Promise<AdminApplicationsPage>;
}

export type AdminShellRepositoryErrorCode =
  | "ADMIN_SHELL_ACTOR_INVALID"
  | "ADMIN_SHELL_QUERY_INVALID"
  | "ADMIN_SHELL_ACCESS_REFUSED"
  | "ADMIN_SHELL_SOURCE_READ_FAILED"
  | "ADMIN_SHELL_TARGET_READ_FAILED"
  | "ADMIN_SHELL_TARGET_RESPONSE_INVALID"
  | "ADMIN_SHELL_MODE_INVALID"
  | "ADMIN_SHELL_SHADOW_GATE_CLOSED"
  | "ADMIN_SHELL_CLOUDSQL_TARGET_REFUSED";

export class AdminShellRepositoryError extends Error {
  constructor(
    readonly code: AdminShellRepositoryErrorCode,
    cause?: unknown,
  ) {
    super("The admin shell repository operation failed.", { cause });
    this.name = "AdminShellRepositoryError";
  }
}

export function canonicalAdminShellActorId(actor: AdminShellActor): string {
  const userId = actor.userId.trim().toLowerCase();
  if (!UUID_PATTERN.test(userId) || userId === NIL_UUID) {
    throw new AdminShellRepositoryError("ADMIN_SHELL_ACTOR_INVALID");
  }
  return userId;
}

export function adminShellRole(value: unknown): AdminShellRole | null {
  return value === "admin" || value === "super_admin" ? value : null;
}

export function canonicalAdminApplicationsQuery(
  query: AdminApplicationsQuery,
): AdminApplicationsQuery {
  const search = query.search?.trim();
  if (
    (query.status !== undefined && !isApplicationStatus(query.status)) ||
    (query.sort !== "submitted" && query.sort !== "score") ||
    !Number.isInteger(query.offset) ||
    query.offset < 0 ||
    query.offset > 2_000_000 ||
    !Number.isInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > 50 ||
    (search !== undefined && search.length > 200)
  ) {
    throw new AdminShellRepositoryError("ADMIN_SHELL_QUERY_INVALID");
  }
  return {
    status: query.status,
    search: search || undefined,
    sort: query.sort,
    offset: query.offset,
    limit: query.limit,
  };
}
