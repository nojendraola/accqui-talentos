import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { isApplicationStatus } from "@/modules/talent/applications/domain/application-status";
import {
  adminShellRole,
  canonicalAdminApplicationsQuery,
  canonicalAdminShellActorId,
  AdminShellRepositoryError,
  type AdminApplicationsPage,
  type AdminApplicationsQuery,
  type AdminShellActor,
  type AdminDashboardSnapshot,
  type AdminShellProfile,
  type AdminShellReadRepository,
} from "./contract";

const PROFILE_COLUMNS = "id,role,full_name,email" as const;
const DASHBOARD_COLUMNS =
  "id,full_name,email,role_interests,status,submitted_at" as const;
const SCORE_SORT_FETCH_CAP = 2000;
type SupabaseDatabase = SupabaseClient<Database>;
type SupabaseDatabaseProvider =
  | SupabaseDatabase
  | (() => Promise<SupabaseDatabase>);

function ilikeOrPattern(term: string): string {
  const like = term.replace(/[\\%_]/g, (match) => `\\${match}`);
  return `"%${like.replace(/(["\\])/g, "\\$1")}%"`;
}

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
  constructor(private readonly provider: SupabaseDatabaseProvider) {}

  private database(): Promise<SupabaseDatabase> {
    return typeof this.provider === "function"
      ? this.provider()
      : Promise.resolve(this.provider);
  }

  async getAdminProfile(
    actor: AdminShellActor,
  ): Promise<AdminShellProfile | null> {
    const userId = canonicalAdminShellActorId(actor);
    try {
      const db = await this.database();
      const { data, error } = await db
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
      const db = await this.database();
      const { data, error } = await db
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

    const db = await this.database();
    const base = () => db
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
          db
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

  async listApplications(
    actor: AdminShellActor,
    unsafeQuery: AdminApplicationsQuery,
  ): Promise<AdminApplicationsPage> {
    const profile = await this.getAdminProfile(actor);
    if (!profile) {
      throw new AdminShellRepositoryError("ADMIN_SHELL_ACCESS_REFUSED");
    }
    const query = canonicalAdminApplicationsQuery(unsafeQuery);
    const db = await this.database();
    const buildQuery = () => {
      let request = db
        .from("applicants")
        .select(DASHBOARD_COLUMNS, { count: "exact" })
        .eq("draft", false);
      if (query.status) request = request.eq("status", query.status);
      if (query.search) {
        const pattern = ilikeOrPattern(query.search);
        request = request.or(
          `full_name.ilike.${pattern},email.ilike.${pattern}`,
        );
      }
      return request
        .order("submitted_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true });
    };

    try {
      const scoreByApplicant = new Map<string, number | null>();
      if (query.sort === "score") {
        const rowsResult = await buildQuery().limit(SCORE_SORT_FETCH_CAP);
        if (rowsResult.error) throw rowsResult.error;
        const rows = [...(rowsResult.data ?? [])];
        if (rows.length > 0) {
          const scoresResult = await db
            .from("candidate_scores")
            .select("applicant_id,total_score")
            .in("applicant_id", rows.map((row) => row.id));
          if (scoresResult.error) throw scoresResult.error;
          for (const score of scoresResult.data ?? []) {
            scoreByApplicant.set(score.applicant_id, score.total_score);
          }
        }
        rows.sort((left, right) => {
          const leftScore = scoreByApplicant.get(left.id) ?? -1;
          const rightScore = scoreByApplicant.get(right.id) ?? -1;
          if (leftScore !== rightScore) return rightScore - leftScore;
          const leftTime = left.submitted_at ?? "";
          const rightTime = right.submitted_at ?? "";
          if (leftTime !== rightTime) return leftTime < rightTime ? 1 : -1;
          return left.id < right.id ? -1 : 1;
        });
        return {
          total: rowsResult.count ?? rows.length,
          applications: rows
            .slice(query.offset, query.offset + query.limit)
            .map((row) => this.applicationRow(
              row,
              scoreByApplicant.get(row.id) ?? null,
            )),
        };
      }

      const rowsResult = await buildQuery().range(
        query.offset,
        query.offset + query.limit - 1,
      );
      if (rowsResult.error) throw rowsResult.error;
      const rows = rowsResult.data ?? [];
      if (rows.length > 0) {
        const scoresResult = await db
          .from("candidate_scores")
          .select("applicant_id,total_score")
          .in("applicant_id", rows.map((row) => row.id));
        if (scoresResult.error) throw scoresResult.error;
        for (const score of scoresResult.data ?? []) {
          scoreByApplicant.set(score.applicant_id, score.total_score);
        }
      }
      return {
        total: rowsResult.count ?? rows.length,
        applications: rows.map((row) => this.applicationRow(
          row,
          scoreByApplicant.get(row.id) ?? null,
        )),
      };
    } catch (error) {
      throw sourceError(error);
    }
  }

  private applicationRow(
    row: {
      id: string;
      full_name: string;
      email: string;
      role_interests: string[] | null;
      status: string;
      submitted_at: string | null;
    },
    score: number | null,
  ) {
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
      score,
    };
  }
}
