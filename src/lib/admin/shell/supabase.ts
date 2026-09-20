import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { isApplicationStatus } from "@/modules/talent/applications/domain/application-status";
import {
  adminShellRole,
  canonicalAdminShellActorId,
  AdminShellRepositoryError,
  type AdminShellActor,
  type AdminDashboardSnapshot,
  type AdminShellProfile,
  type AdminShellReadRepository,
} from "./contract";

const PROFILE_COLUMNS = "id,role,full_name,email" as const;
const DASHBOARD_COLUMNS =
  "id,full_name,email,role_interests,status,submitted_at" as const;

function submittedAt(value: string | null): string | null {
  if (value === null) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) {
    throw new AdminShellRepositoryError("ADMIN_SHELL_TARGET_RESPONSE_INVALID");
  }
  return new Date(time).toISOString();
}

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

  async getDashboardSnapshot(
    actor: AdminShellActor,
  ): Promise<AdminDashboardSnapshot> {
    const profile = await this.getAdminProfile(actor);
    if (!profile) {
      throw new AdminShellRepositoryError("ADMIN_SHELL_ACCESS_REFUSED");
    }

    const base = () => this.db
      .from("applicants")
      .select("*", { count: "exact", head: true })
      .eq("draft", false);
    try {
      const [total, fresh, shortlisted, interview, accepted, recent] =
        await Promise.all([
          base(),
          base().eq("status", "new"),
          base().eq("status", "shortlisted"),
          base().in("status", [
            "interview_invited",
            "interview_booked",
            "interview_complete",
          ]),
          base().eq("status", "accepted"),
          this.db
            .from("applicants")
            .select(DASHBOARD_COLUMNS)
            .eq("draft", false)
            .order("submitted_at", { ascending: false, nullsFirst: false })
            .order("id", { ascending: true })
            .limit(10),
        ]);
      for (const result of [
        total,
        fresh,
        shortlisted,
        interview,
        accepted,
        recent,
      ]) {
        if (result.error) throw result.error;
      }

      const recentApplications = (recent.data ?? []).map((row) => {
        if (!isApplicationStatus(row.status)) {
          throw new AdminShellRepositoryError(
            "ADMIN_SHELL_TARGET_RESPONSE_INVALID",
          );
        }
        return {
          id: row.id,
          fullName: row.full_name,
          email: row.email,
          roleInterests: row.role_interests ?? [],
          status: row.status,
          submittedAt: submittedAt(row.submitted_at),
        };
      });
      return {
        stats: {
          total: total.count ?? 0,
          new: fresh.count ?? 0,
          shortlisted: shortlisted.count ?? 0,
          interview: interview.count ?? 0,
          accepted: accepted.count ?? 0,
        },
        recentApplications,
      };
    } catch (error) {
      throw sourceError(error);
    }
  }
}
