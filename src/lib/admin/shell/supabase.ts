import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  adminShellRole,
  canonicalAdminShellActorId,
  AdminShellRepositoryError,
  type AdminShellActor,
  type AdminShellProfile,
  type AdminShellReadRepository,
} from "./contract";

const PROFILE_COLUMNS = "id,role,full_name,email" as const;

function sourceError(cause: unknown): AdminShellRepositoryError {
  return cause instanceof AdminShellRepositoryError
    ? cause
    : new AdminShellRepositoryError("ADMIN_SHELL_SOURCE_READ_FAILED", cause);
}

export class SupabaseAdminShellReadRepository
implements AdminShellReadRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async getAdminProfile(
    actor: AdminShellActor,
  ): Promise<AdminShellProfile | null> {
    const userId = canonicalAdminShellActorId(actor);
    try {
      const { data, error } = await this.db
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      const role = adminShellRole(data?.role);
      if (!data || !role) return null;
      return {
        userId,
        role,
        fullName: data.full_name,
        email: data.email,
      };
    } catch (error) {
      throw sourceError(error);
    }
  }

  async listPausedTemplateKeys(
    actor: AdminShellActor,
  ): Promise<readonly string[]> {
    const profile = await this.getAdminProfile(actor);
    if (!profile) {
      throw new AdminShellRepositoryError("ADMIN_SHELL_ACCESS_REFUSED");
    }

    try {
      const { data, error } = await this.db
        .from("email_template_overrides")
        .select("template_key")
        .eq("disabled", true)
        .order("template_key", { ascending: true });
      if (error) throw error;
      return (data ?? []).map((row) => row.template_key);
    } catch (error) {
      throw sourceError(error);
    }
  }
}
