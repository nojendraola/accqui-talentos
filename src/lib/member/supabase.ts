import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  canonicalMemberActorId,
  canonicalNotificationLimit,
  memberNonNegativeInteger,
  MemberRepositoryError,
  memberTimestamp,
  type MemberBetaLevel,
  type MemberBetaTester,
  type MemberFeatureRequest,
  type MemberNotification,
  type MemberNotificationSnapshot,
  type MemberReadRepository,
  type MemberActor,
} from "./contract";

const NOTIFICATION_COLUMNS =
  "id,kind,title,body,url,read_at,created_at" as const;
const BETA_COLUMNS =
  "level,bugs_found,feedback_count,suggestions,joined_at" as const;
const FEATURE_COLUMNS =
  "id,title,description,votes,status,created_at" as const;

function sourceError(cause: unknown): MemberRepositoryError {
  return cause instanceof MemberRepositoryError
    ? cause
    : new MemberRepositoryError("MEMBER_SOURCE_READ_FAILED", cause);
}

function notificationFromRow(row: {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  url: string | null;
  read_at: string | null;
  created_at: string;
}): MemberNotification {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    url: row.url,
    readAt: row.read_at ? memberTimestamp(row.read_at, "source") : null,
    createdAt: memberTimestamp(row.created_at, "source"),
  };
}

export class SupabaseMemberReadRepository implements MemberReadRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async getNotificationSnapshot(
    actor: MemberActor,
    requestedLimit: number,
  ): Promise<MemberNotificationSnapshot> {
    const userId = canonicalMemberActorId(actor);
    const limit = canonicalNotificationLimit(requestedLimit);
    try {
      const unreadPromise = this.db
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .is("read_at", null);
      const listPromise = limit > 0
        ? this.db
            .from("notifications")
            .select(NOTIFICATION_COLUMNS)
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(limit)
        : Promise.resolve({ data: [], error: null });
      const [unreadResult, listResult] = await Promise.all([
        unreadPromise,
        listPromise,
      ]);
      if (unreadResult.error) throw unreadResult.error;
      if (listResult.error) throw listResult.error;
      return {
        notifications: (listResult.data ?? []).map(notificationFromRow),
        unreadCount: memberNonNegativeInteger(
          unreadResult.count ?? 0,
          "source",
        ),
      };
    } catch (error) {
      throw sourceError(error);
    }
  }

  async getBetaTester(actor: MemberActor): Promise<MemberBetaTester | null> {
    const userId = canonicalMemberActorId(actor);
    try {
      const { data, error } = await this.db
        .from("beta_testers")
        .select(BETA_COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        level: data.level as MemberBetaLevel,
        bugsFound: memberNonNegativeInteger(data.bugs_found, "source"),
        feedbackCount: memberNonNegativeInteger(data.feedback_count, "source"),
        suggestions: memberNonNegativeInteger(data.suggestions, "source"),
        joinedAt: memberTimestamp(data.joined_at, "source"),
      };
    } catch (error) {
      throw sourceError(error);
    }
  }

  async listFeatureRequests(
    actor?: MemberActor,
  ): Promise<readonly MemberFeatureRequest[]> {
    if (actor) canonicalMemberActorId(actor);
    try {
      const { data, error } = await this.db
        .from("feature_requests")
        .select(FEATURE_COLUMNS)
        .order("votes", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        votes: memberNonNegativeInteger(row.votes, "source"),
        status: row.status,
        createdAt: memberTimestamp(row.created_at, "source"),
      }));
    } catch (error) {
      throw sourceError(error);
    }
  }
}
