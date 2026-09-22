import "server-only";

import type { QueryResultRow } from "pg";
import type { PlatformRepository } from "@/lib/platform/platform-repository";
import {
  CommunityRepositoryError,
  requireCommunityUuid,
} from "@/lib/community/repository";
import type {
  AddCommentCommand,
  CommunityAdminContext,
  CommunityAdminOverview,
  CommunityActor,
  CommunityComment,
  CommunityEvent,
  CommunityOverview,
  CommunityPost,
  CommunityRepository,
  CommunityThread,
  CreateAnnouncementCommand,
  CreateDiscussionCommand,
  CreateEventCommand,
} from "@/lib/community/types";

export const COMMUNITY_ADMIN_CONTEXT_SQL = `
SELECT admin_context.email, admin_context.role
FROM accqui_runtime.community_admin_context() AS admin_context;
`;

export const COMMUNITY_ADMIN_ANNOUNCEMENTS_SQL = `
SELECT
  post.id::text,
  post.title,
  post.body,
  post.kind::text,
  post.pinned,
  post.created_at,
  post.author_id::text
FROM public.community_posts AS post
WHERE post.kind = 'announcement'
ORDER BY post.pinned DESC, post.created_at DESC, post.id DESC
LIMIT 50;
`;

export const COMMUNITY_ADMIN_EVENTS_SQL = `
SELECT
  event.id::text,
  event.title,
  event.description,
  event.starts_at,
  event.location,
  event.url
FROM public.community_events AS event
ORDER BY event.starts_at DESC NULLS LAST, event.id DESC
LIMIT 50;
`;

export const COMMUNITY_ANNOUNCEMENTS_SQL = `
SELECT
  post.id::text,
  post.title,
  post.body,
  post.kind::text,
  post.pinned,
  post.created_at,
  post.author_id::text
FROM public.community_posts AS post
WHERE post.kind = 'announcement'
ORDER BY post.pinned DESC, post.created_at DESC, post.id DESC
LIMIT 10;
`;

export const COMMUNITY_DISCUSSIONS_SQL = `
SELECT
  post.id::text,
  post.title,
  post.body,
  post.kind::text,
  post.pinned,
  post.created_at,
  post.author_id::text
FROM public.community_posts AS post
WHERE post.kind = 'discussion'
ORDER BY post.created_at DESC, post.id DESC
LIMIT 20;
`;

export const COMMUNITY_EVENTS_SQL = `
SELECT
  event.id::text,
  event.title,
  event.description,
  event.starts_at,
  event.location,
  event.url
FROM public.community_events AS event
WHERE event.starts_at >= $1::timestamptz
ORDER BY event.starts_at ASC, event.id ASC
LIMIT 5;
`;

export const COMMUNITY_POST_SQL = `
SELECT
  post.id::text,
  post.title,
  post.body,
  post.kind::text,
  post.pinned,
  post.created_at,
  post.author_id::text,
  accqui_runtime.community_display_name(post.author_id) AS author_name
FROM public.community_posts AS post
WHERE post.id = $1::uuid
LIMIT 1;
`;

export const COMMUNITY_COMMENTS_SQL = `
SELECT
  comment.id::text,
  comment.body,
  comment.created_at,
  comment.author_id::text,
  accqui_runtime.community_display_name(comment.author_id) AS author_name
FROM public.community_comments AS comment
WHERE comment.post_id = $1::uuid
ORDER BY comment.created_at ASC, comment.id ASC;
`;

export const COMMUNITY_CREATE_DISCUSSION_SQL = `
SELECT accqui_runtime.create_community_discussion(
  $1::text,
  $2::text
)::text AS id;
`;

export const COMMUNITY_ADD_COMMENT_SQL = `
SELECT accqui_runtime.add_community_comment(
  $1::uuid,
  $2::text
)::text AS id;
`;

export const COMMUNITY_CREATE_ANNOUNCEMENT_SQL = `
SELECT accqui_runtime.create_community_announcement(
  $1::text,
  $2::text,
  $3::boolean
)::text AS id;
`;

export const COMMUNITY_CREATE_EVENT_SQL = `
SELECT accqui_runtime.create_community_event(
  $1::text,
  $2::text,
  $3::timestamptz,
  $4::text,
  $5::text
)::text AS id;
`;

export const COMMUNITY_DELETE_POST_SQL = `
SELECT accqui_runtime.delete_community_post($1::uuid) AS changed;
`;

export const COMMUNITY_DELETE_EVENT_SQL = `
SELECT accqui_runtime.delete_community_event($1::uuid) AS changed;
`;

export const COMMUNITY_SET_PINNED_SQL = `
SELECT accqui_runtime.set_community_post_pinned(
  $1::uuid,
  $2::boolean
) AS changed;
`;

type PostRow = QueryResultRow & {
  id: string;
  title: string;
  body: string | null;
  kind: string;
  pinned: boolean;
  created_at: Date | string;
  author_id: string | null;
  author_name?: string | null;
};

type EventRow = QueryResultRow & {
  id: string;
  title: string;
  description: string | null;
  starts_at: Date | string | null;
  location: string | null;
  url: string | null;
};

type CommentRow = QueryResultRow & {
  id: string;
  body: string;
  created_at: Date | string;
  author_id: string | null;
  author_name: string | null;
};

type IdRow = QueryResultRow & {
  id: string;
};

type AdminContextRow = QueryResultRow & {
  email: string;
  role: string;
};

type ChangedRow = QueryResultRow & {
  changed: boolean;
};

function iso(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED");
  }
  return parsed.toISOString();
}

function nullableIso(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

function postFromRow(row: PostRow): CommunityPost {
  if (row.kind !== "announcement" && row.kind !== "discussion") {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED");
  }
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    kind: row.kind,
    pinned: row.pinned,
    createdAt: iso(row.created_at),
    authorId: row.author_id,
    authorName: row.author_name?.trim() || null,
  };
}

function adminContextFromRows(
  rows: readonly AdminContextRow[],
): CommunityAdminContext | null {
  if (rows.length > 1) {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED");
  }
  const row = rows[0];
  if (!row) return null;
  if (row.role !== "admin" && row.role !== "super_admin") {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED");
  }
  const email = row.email.trim();
  if (!email) {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED");
  }
  return { email, role: row.role };
}

function changedFromRows(rows: readonly ChangedRow[]): boolean {
  if (rows.length !== 1 || typeof rows[0]?.changed !== "boolean") {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED");
  }
  return rows[0].changed;
}

export class CloudSqlCommunityRepository implements CommunityRepository {
  constructor(private readonly platform: PlatformRepository) {}

  async getAdminContext(
    actor: CommunityActor,
  ): Promise<CommunityAdminContext | null> {
    try {
      return await this.platform.withActor(actor, async (session) => {
        const { rows } = await session.query<AdminContextRow>(
          COMMUNITY_ADMIN_CONTEXT_SQL,
          [],
        );
        return adminContextFromRows(rows);
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED", error);
    }
  }

  async listAdminOverview(
    actor: CommunityActor,
  ): Promise<CommunityAdminOverview> {
    try {
      return await this.platform.withActor(actor, async (session) => {
        const contextResult = await session.query<AdminContextRow>(
          COMMUNITY_ADMIN_CONTEXT_SQL,
          [],
        );
        if (!adminContextFromRows(contextResult.rows)) {
          throw new CommunityRepositoryError("COMMUNITY_ADMIN_REQUIRED");
        }
        const [announcements, events] = await Promise.all([
          session.query<PostRow>(COMMUNITY_ADMIN_ANNOUNCEMENTS_SQL, []),
          session.query<EventRow>(COMMUNITY_ADMIN_EVENTS_SQL, []),
        ]);
        return {
          announcements: announcements.rows.map(postFromRow),
          events: events.rows.map((event) => ({
            id: event.id,
            title: event.title,
            description: event.description,
            startsAt: nullableIso(event.starts_at),
            location: event.location,
            url: event.url,
          })),
        };
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED", error);
    }
  }

  async listOverview(
    actor: CommunityActor,
    nowIso: string,
  ): Promise<CommunityOverview> {
    try {
      return await this.platform.withActor(actor, async (session) => {
        const announcements = await session.query<PostRow>(
          COMMUNITY_ANNOUNCEMENTS_SQL,
          [],
        );
        const discussions = await session.query<PostRow>(
          COMMUNITY_DISCUSSIONS_SQL,
          [],
        );
        const events = await session.query<EventRow>(COMMUNITY_EVENTS_SQL, [
          nowIso,
        ]);
        return {
          announcements: announcements.rows.map(postFromRow),
          discussions: discussions.rows.map(postFromRow),
          events: events.rows.map(
            (event): CommunityEvent => ({
              id: event.id,
              title: event.title,
              description: event.description,
              startsAt: nullableIso(event.starts_at),
              location: event.location,
              url: event.url,
            }),
          ),
        };
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED", error);
    }
  }

  async getPost(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityPost | null> {
    const id = requireCommunityUuid(postId);
    try {
      return await this.platform.withActor(actor, async (session) => {
        const { rows } = await session.query<PostRow>(COMMUNITY_POST_SQL, [id]);
        if (rows.length > 1) {
          throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED");
        }
        return rows[0] ? postFromRow(rows[0]) : null;
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED", error);
    }
  }

  async getThread(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityThread | null> {
    const id = requireCommunityUuid(postId);
    try {
      return await this.platform.withActor(actor, async (session) => {
        const postResult = await session.query<PostRow>(COMMUNITY_POST_SQL, [id]);
        if (postResult.rows.length > 1) {
          throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED");
        }
        const postRow = postResult.rows[0];
        if (!postRow) return null;
        const commentsResult = await session.query<CommentRow>(
          COMMUNITY_COMMENTS_SQL,
          [id],
        );
        const comments: CommunityComment[] = commentsResult.rows.map((comment) => ({
          id: comment.id,
          body: comment.body,
          createdAt: iso(comment.created_at),
          authorId: comment.author_id,
          authorName: comment.author_name?.trim() || "Member",
        }));
        return { post: postFromRow(postRow), comments };
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_READ_FAILED", error);
    }
  }

  async createDiscussion(
    actor: CommunityActor,
    command: CreateDiscussionCommand,
  ): Promise<string> {
    try {
      return await this.platform.withActor(actor, async (session) => {
        const { rows } = await session.query<IdRow>(
          COMMUNITY_CREATE_DISCUSSION_SQL,
          [command.title, command.body],
        );
        const id = rows[0]?.id;
        if (rows.length !== 1 || !id) {
          throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED");
        }
        return requireCommunityUuid(id);
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED", error);
    }
  }

  async addComment(
    actor: CommunityActor,
    command: AddCommentCommand,
  ): Promise<void> {
    const postId = requireCommunityUuid(command.postId);
    try {
      await this.platform.withActor(actor, async (session) => {
        const { rows } = await session.query<IdRow>(COMMUNITY_ADD_COMMENT_SQL, [
          postId,
          command.body,
        ]);
        if (rows.length !== 1 || !rows[0]?.id) {
          throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED");
        }
        requireCommunityUuid(rows[0].id);
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED", error);
    }
  }

  async createAnnouncement(
    actor: CommunityActor,
    command: CreateAnnouncementCommand,
  ): Promise<string> {
    try {
      return await this.platform.withActor(actor, async (session) => {
        const { rows } = await session.query<IdRow>(
          COMMUNITY_CREATE_ANNOUNCEMENT_SQL,
          [command.title, command.body, command.pinned],
        );
        const id = rows[0]?.id;
        if (rows.length !== 1 || !id) {
          throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED");
        }
        return requireCommunityUuid(id);
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED", error);
    }
  }

  async createEvent(
    actor: CommunityActor,
    command: CreateEventCommand,
  ): Promise<string> {
    try {
      return await this.platform.withActor(actor, async (session) => {
        const { rows } = await session.query<IdRow>(COMMUNITY_CREATE_EVENT_SQL, [
          command.title,
          command.description,
          command.startsAt,
          command.location,
          command.url,
        ]);
        const id = rows[0]?.id;
        if (rows.length !== 1 || !id) {
          throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED");
        }
        return requireCommunityUuid(id);
      });
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED", error);
    }
  }

  async deletePost(
    actor: CommunityActor,
    postId: string,
  ): Promise<boolean> {
    const id = requireCommunityUuid(postId);
    try {
      return await this.platform.withActor(actor, async (session) =>
        changedFromRows(
          (await session.query<ChangedRow>(COMMUNITY_DELETE_POST_SQL, [id])).rows,
        ),
      );
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED", error);
    }
  }

  async deleteEvent(
    actor: CommunityActor,
    eventId: string,
  ): Promise<boolean> {
    const id = requireCommunityUuid(eventId);
    try {
      return await this.platform.withActor(actor, async (session) =>
        changedFromRows(
          (await session.query<ChangedRow>(COMMUNITY_DELETE_EVENT_SQL, [id])).rows,
        ),
      );
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED", error);
    }
  }

  async setPinned(
    actor: CommunityActor,
    postId: string,
    pinned: boolean,
  ): Promise<boolean> {
    const id = requireCommunityUuid(postId);
    try {
      return await this.platform.withActor(actor, async (session) =>
        changedFromRows(
          (
            await session.query<ChangedRow>(COMMUNITY_SET_PINNED_SQL, [
              id,
              pinned,
            ])
          ).rows,
        ),
      );
    } catch (error) {
      if (error instanceof CommunityRepositoryError) throw error;
      throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_WRITE_FAILED", error);
    }
  }
}
