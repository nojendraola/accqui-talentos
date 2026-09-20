import "server-only";

import type { QueryResultRow } from "pg";
import type { PlatformRepository } from "@/lib/platform/platform-repository";
import {
  adminShellRole,
  canonicalAdminShellActorId,
  AdminShellRepositoryError,
  type AdminShellActor,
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

type ProfileRow = QueryResultRow & {
  user_id: string;
  role: string;
  full_name: string | null;
  email: string;
};

type PausedTemplateRow = QueryResultRow & { template_key: string };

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
}
