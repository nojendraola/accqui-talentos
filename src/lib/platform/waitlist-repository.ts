import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import type { GiveawayEntry } from "@/lib/waitlist/giveaway";
import {
  platformCloudSqlExecutor,
  type PlatformSqlExecutor,
} from "@/lib/platform/cloud-sql";

export type WaitlistJoinCommand = {
  email: string;
  city: string | null;
  source: string;
  userAgent: string | null;
  referrer: string | null;
  giveaway: GiveawayEntry | null;
};

export type WaitlistJoinOutcome =
  | "created"
  | "giveaway_completed"
  | "already_exists";

/**
 * The first PlatformRepository domain seam.
 *
 * Callers describe the business operation and never receive a Supabase client,
 * PostgREST error or table row. That keeps the server action stable while the
 * implementation later moves to parameterised Cloud SQL transactions.
 */
export interface WaitlistRepository {
  join(command: WaitlistJoinCommand): Promise<WaitlistJoinOutcome>;
}

export class WaitlistRepositoryError extends Error {
  constructor(readonly code: string, cause?: unknown) {
    super("The waitlist repository operation failed.", { cause });
    this.name = "WaitlistRepositoryError";
  }
}

export class SupabaseWaitlistRepository implements WaitlistRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async join(command: WaitlistJoinCommand): Promise<WaitlistJoinOutcome> {
    const { error } = await this.db.from("waitlist").insert({
      email: command.email,
      city: command.city,
      source: command.source,
      user_agent: command.userAgent,
      referrer: command.referrer,
      ...(command.giveaway
        ? {
            full_name: command.giveaway.fullName,
            postcode: command.giveaway.postcode,
            address: command.giveaway.address,
            instagram_handle: command.giveaway.instagramHandle,
            // Submission is not verification. A person checks the follow.
            instagram_verification_status: "pending",
          }
        : {}),
    });

    if (!error) return "created";
    if (error.code !== "23505") {
      throw new WaitlistRepositoryError(error.code, error);
    }
    if (!command.giveaway) return "already_exists";

    return (await this.backfillGiveaway(command.email, command.giveaway))
      ? "giveaway_completed"
      : "already_exists";
  }

  /**
   * Preserve the current no-overwrite duplicate behavior during the seam-only
   * phase. The Cloud SQL implementation must replace this read/update pair with
   * one atomic `INSERT ... ON CONFLICT ... DO UPDATE` statement before it is
   * allowed to become a writer.
   */
  private async backfillGiveaway(
    email: string,
    entry: GiveawayEntry,
  ): Promise<boolean> {
    // The unique index is on lower(email), so match the same way. Escape LIKE
    // wildcards so an address containing `_` or `%` cannot match another row.
    const pattern = email.replace(/[\\%_]/g, (match) => `\\${match}`);
    const { data: row, error } = await this.db
      .from("waitlist")
      .select("id, full_name, postcode, address, instagram_handle")
      .ilike("email", pattern)
      .limit(1)
      .maybeSingle();
    if (error || !row) {
      if (error) console.error("[waitlist] backfill lookup failed:", error.code);
      return false;
    }

    const patch: Database["public"]["Tables"]["waitlist"]["Update"] = {};
    if (!row.full_name) patch.full_name = entry.fullName;
    if (!row.postcode) patch.postcode = entry.postcode;
    if (!row.address) patch.address = entry.address;
    const completedGiveaway = !row.instagram_handle;
    if (completedGiveaway) {
      patch.instagram_handle = entry.instagramHandle;
      patch.instagram_verification_status = "pending";
    }
    if (Object.keys(patch).length === 0) return false;

    const { error: updateError } = await this.db
      .from("waitlist")
      .update(patch)
      .eq("id", row.id);
    if (updateError) {
      console.error("[waitlist] backfill update failed:", updateError.code);
      return false;
    }
    return completedGiveaway;
  }
}

type CloudSqlWaitlistOutcomeRow = {
  outcome: WaitlistJoinOutcome;
};

/** The runtime role receives EXECUTE on this function, not direct PII access. */
export const CLOUD_SQL_WAITLIST_JOIN = `
SELECT accqui_runtime.join_waitlist(
  $1::text,
  $2::text,
  $3::text,
  $4::text,
  $5::text,
  $6::text,
  $7::text,
  $8::text,
  $9::text,
  $10::boolean
) AS outcome;
`;

export class CloudSqlWaitlistRepository implements WaitlistRepository {
  constructor(private readonly db: PlatformSqlExecutor) {}

  async join(command: WaitlistJoinCommand): Promise<WaitlistJoinOutcome> {
    try {
      const { rows } = await this.db.query<CloudSqlWaitlistOutcomeRow>(
        CLOUD_SQL_WAITLIST_JOIN,
        [
          command.email,
          command.city,
          command.source,
          command.userAgent,
          command.referrer,
          command.giveaway?.fullName ?? null,
          command.giveaway?.postcode ?? null,
          command.giveaway?.address ?? null,
          command.giveaway?.instagramHandle ?? null,
          command.giveaway !== null,
        ],
      );
      const outcome = rows[0]?.outcome;
      if (
        outcome !== "created" &&
        outcome !== "giveaway_completed" &&
        outcome !== "already_exists"
      ) {
        throw new WaitlistRepositoryError("CLOUD_SQL_INVALID_OUTCOME");
      }
      return outcome;
    } catch (error) {
      if (error instanceof WaitlistRepositoryError) throw error;
      const code =
        typeof error === "object" && error && "code" in error
          ? String(error.code)
          : "CLOUD_SQL_QUERY_FAILED";
      throw new WaitlistRepositoryError(code, error);
    }
  }
}

/**
 * Supabase remains authoritative by default. Cloud SQL can only be selected by
 * an explicit staging environment; production refuses the setting closed.
 */
export function platformWaitlistRepository(): WaitlistRepository {
  const mode = process.env.ACCQUI_WAITLIST_REPOSITORY_MODE?.trim() || "supabase";
  if (mode === "cloud-sql") {
    const stagingIdentityMatches =
      process.env.ACCQUI_DEPLOYMENT_ENVIRONMENT === "staging" &&
      process.env.GOOGLE_CLOUD_PROJECT === "accqui-rewards-production" &&
      process.env.ACCQUI_PLATFORM_SQL_INSTANCE ===
        "accqui-rewards-production:europe-west2:accqui-platform-staging" &&
      process.env.ACCQUI_PLATFORM_SQL_USER?.replace(
        /\.gserviceaccount\.com$/u,
        "",
      ) ===
        "accqui-platform-runtime-stg@accqui-rewards-production.iam";
    if (
      process.env.ACCQUI_WAITLIST_CLOUDSQL_WRITES_ENABLED !== "true" ||
      !stagingIdentityMatches
    ) {
      throw new WaitlistRepositoryError("CLOUD_SQL_WAITLIST_NOT_STAGING");
    }
    return new CloudSqlWaitlistRepository(platformCloudSqlExecutor());
  }
  if (mode !== "supabase") {
    throw new WaitlistRepositoryError("WAITLIST_REPOSITORY_MODE_INVALID");
  }
  return new SupabaseWaitlistRepository(supabaseAdmin());
}
