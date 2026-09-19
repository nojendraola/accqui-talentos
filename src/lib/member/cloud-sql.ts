import "server-only";

import type { QueryResultRow } from "pg";
import type { PlatformRepository } from "@/lib/platform/platform-repository";
import {
  canonicalMemberActorId,
  canonicalNotificationLimit,
  memberNonNegativeInteger,
  MemberRepositoryError,
  memberTimestamp,
  type MemberActor,
  type MemberBetaLevel,
  type MemberBetaTester,
  type MemberFeatureRequest,
  type MemberNotification,
  type MemberNotificationSnapshot,
  type MemberReadRepository,
} from "./contract";

export const MEMBER_NOTIFICATIONS_SQL = `
SELECT
  notification.id::text,
  notification.kind,
  notification.title,
  notification.body,
  notification.url,
  notification.read_at,
  notification.created_at
FROM public.notifications AS notification
WHERE notification.user_id = (SELECT app_identity.current_user_id())
ORDER BY notification.created_at DESC, notification.id DESC
LIMIT $1::integer;
`;

export const MEMBER_UNREAD_NOTIFICATION_COUNT_SQL = `
SELECT pg_catalog.count(*)::integer AS unread_count
FROM public.notifications AS notification
WHERE notification.user_id = (SELECT app_identity.current_user_id())
  AND notification.read_at IS NULL;
`;

export const MEMBER_BETA_TESTER_SQL = `
SELECT
  tester.level::text,
  tester.bugs_found,
  tester.feedback_count,
  tester.suggestions,
  tester.joined_at
FROM public.beta_testers AS tester
WHERE tester.user_id = (SELECT app_identity.current_user_id())
LIMIT 2;
`;

export const MEMBER_FEATURE_REQUESTS_SQL = `
SELECT
  request.id::text,
  request.title,
  request.description,
  request.votes,
  request.status,
  request.created_at
FROM public.feature_requests AS request
WHERE (SELECT app_identity.current_user_id()) IS NOT NULL
ORDER BY request.votes DESC, request.created_at DESC, request.id DESC;
`;

type NotificationRow = QueryResultRow & {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  url: string | null;
  read_at: Date | string | null;
  created_at: Date | string;
};

type UnreadCountRow = QueryResultRow & { unread_count: number };

type BetaTesterRow = QueryResultRow & {
  level: string;
  bugs_found: number;
  feedback_count: number;
  suggestions: number;
  joined_at: Date | string;
};

type FeatureRequestRow = QueryResultRow & {
  id: string;
  title: string;
  description: string | null;
  votes: number;
  status: string;
  created_at: Date | string;
};

function targetError(cause: unknown): MemberRepositoryError {
  return cause instanceof MemberRepositoryError
    ? cause
    : new MemberRepositoryError("MEMBER_TARGET_READ_FAILED", cause);
}

function single<Row>(rows: readonly Row[]): Row {
  if (rows.length !== 1) {
    throw new MemberRepositoryError("MEMBER_TARGET_RESPONSE_INVALID");
  }
  return rows[0] as Row;
}

function notificationFromRow(row: NotificationRow): MemberNotification {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    url: row.url,
    readAt: row.read_at ? memberTimestamp(row.read_at, "target") : null,
    createdAt: memberTimestamp(row.created_at, "target"),
  };
}

function betaLevel(value: string): MemberBetaLevel {
  if (
    value !== "bronze" &&
    value !== "silver" &&
    value !== "gold" &&
    value !== "founding_tester"
  ) {
    throw new MemberRepositoryError("MEMBER_TARGET_RESPONSE_INVALID");
  }
  return value;
}

/** Read-only adapter. It exposes no Cloud SQL mutation capability. */
export class CloudSqlMemberReadRepository implements MemberReadRepository {
  constructor(private readonly platform: PlatformRepository) {}

  async getNotificationSnapshot(
    actor: MemberActor,
    requestedLimit: number,
  ): Promise<MemberNotificationSnapshot> {
    const userId = canonicalMemberActorId(actor);
    const limit = canonicalNotificationLimit(requestedLimit);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const unreadResult = await session.query<UnreadCountRow>(
          MEMBER_UNREAD_NOTIFICATION_COUNT_SQL,
          [],
        );
        const notifications = limit > 0
          ? await session.query<NotificationRow>(MEMBER_NOTIFICATIONS_SQL, [limit])
          : { rows: [] as NotificationRow[] };
        return {
          notifications: notifications.rows.map(notificationFromRow),
          unreadCount: memberNonNegativeInteger(
            single(unreadResult.rows).unread_count,
            "target",
          ),
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async getBetaTester(actor: MemberActor): Promise<MemberBetaTester | null> {
    const userId = canonicalMemberActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const { rows } = await session.query<BetaTesterRow>(
          MEMBER_BETA_TESTER_SQL,
          [],
        );
        if (rows.length > 1) {
          throw new MemberRepositoryError("MEMBER_TARGET_RESPONSE_INVALID");
        }
        const row = rows[0];
        if (!row) return null;
        return {
          level: betaLevel(row.level),
          bugsFound: memberNonNegativeInteger(row.bugs_found, "target"),
          feedbackCount: memberNonNegativeInteger(
            row.feedback_count,
            "target",
          ),
          suggestions: memberNonNegativeInteger(row.suggestions, "target"),
          joinedAt: memberTimestamp(row.joined_at, "target"),
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async listFeatureRequests(
    actor?: MemberActor,
  ): Promise<readonly MemberFeatureRequest[]> {
    if (!actor) {
      throw new MemberRepositoryError("MEMBER_ACTOR_INVALID");
    }
    const userId = canonicalMemberActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const { rows } = await session.query<FeatureRequestRow>(
          MEMBER_FEATURE_REQUESTS_SQL,
          [],
        );
        return rows.map((row) => ({
          id: row.id,
          title: row.title,
          description: row.description,
          votes: memberNonNegativeInteger(row.votes, "target"),
          status: row.status,
          createdAt: memberTimestamp(row.created_at, "target"),
        }));
      });
    } catch (error) {
      throw targetError(error);
    }
  }
}
