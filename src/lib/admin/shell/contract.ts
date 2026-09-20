import "server-only";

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

export interface AdminShellReadRepository {
  /** Returns null for a valid identity that does not hold an admin role. */
  getAdminProfile(actor: AdminShellActor): Promise<AdminShellProfile | null>;

  /**
   * Lists disabled template keys only after independently proving the same
   * actor still holds an admin role.
   */
  listPausedTemplateKeys(actor: AdminShellActor): Promise<readonly string[]>;
}

export type AdminShellRepositoryErrorCode =
  | "ADMIN_SHELL_ACTOR_INVALID"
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
