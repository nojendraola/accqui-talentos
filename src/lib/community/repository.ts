import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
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

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export type CommunityRepositoryErrorCode =
  | "COMMUNITY_ACTOR_INVALID"
  | "COMMUNITY_ADMIN_REQUIRED"
  | "COMMUNITY_POST_ID_INVALID"
  | "COMMUNITY_SUPABASE_READ_FAILED"
  | "COMMUNITY_SUPABASE_WRITE_FAILED"
  | "COMMUNITY_CLOUDSQL_READ_FAILED"
  | "COMMUNITY_CLOUDSQL_WRITE_FAILED"
  | "COMMUNITY_REPOSITORY_MODE_INVALID"
  | "COMMUNITY_SHADOW_GATE_CLOSED"
  | "COMMUNITY_CLOUDSQL_TARGET_REFUSED";

export class CommunityRepositoryError extends Error {
  constructor(
    readonly code: CommunityRepositoryErrorCode,
    cause?: unknown,
  ) {
    super("The community repository operation failed.", { cause });
    this.name = "CommunityRepositoryError";
  }
}

export function requireCommunityUuid(
  value: string,
  code:
    | "COMMUNITY_ACTOR_INVALID"
    | "COMMUNITY_POST_ID_INVALID" = "COMMUNITY_POST_ID_INVALID",
): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized) || normalized === NIL_UUID) {
    throw new CommunityRepositoryError(code);
  }
  return normalized;
}

function actorId(actor: CommunityActor): string {
  return requireCommunityUuid(actor.userId, "COMMUNITY_ACTOR_INVALID");
}

function profileName(profile: {
  full_name: string | null;
  email: string;
} | null | undefined): string | null {
  return profile?.full_name?.trim() || profile?.email || null;
}

function iso(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
  }
  return parsed.toISOString();
}

function mapPost(
  row: Database["public"]["Tables"]["community_posts"]["Row"],
  authorName: string | null = null,
): CommunityPost {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    kind: row.kind,
    pinned: row.pinned,
    createdAt: iso(row.created_at),
    authorId: row.author_id,
    authorName,
  };
}

export class SupabaseCommunityRepository implements CommunityRepository {
  constructor(
    // The session-bound client performs identity and role reads and every
    // ordinary member operation. The privileged client is used only after
    // requireAdmin() succeeds, preserving the legacy RLS-bypass boundary for
    // moderation tables that intentionally have no admin write policies.
    private readonly db: SupabaseClient<Database>,
    private readonly createAdminDb: () => SupabaseClient<Database>,
  ) {}

  async getAdminContext(
    actor: CommunityActor,
  ): Promise<CommunityAdminContext | null> {
    const userId = actorId(actor);
    const { data, error } = await this.db
      .from("profiles")
      .select("email, role")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
    }
    if (!data || (data.role !== "admin" && data.role !== "super_admin")) {
      return null;
    }
    return { email: data.email, role: data.role };
  }

  private async requireAdmin(actor: CommunityActor): Promise<{
    userId: string;
    context: CommunityAdminContext;
  }> {
    const userId = actorId(actor);
    const context = await this.getAdminContext(actor);
    if (!context) {
      throw new CommunityRepositoryError("COMMUNITY_ADMIN_REQUIRED");
    }
    return { userId, context };
  }

  async listAdminOverview(
    actor: CommunityActor,
  ): Promise<CommunityAdminOverview> {
    await this.requireAdmin(actor);
    const [announcementsResult, eventsResult] = await Promise.all([
      this.db
        .from("community_posts")
        .select("id, title, body, kind, pinned, created_at, updated_at, author_id")
        .eq("kind", "announcement")
        .order("pinned", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(50),
      this.db
        .from("community_events")
        .select("id, title, description, starts_at, location, url")
        .order("starts_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .limit(50),
    ]);
    if (announcementsResult.error || eventsResult.error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
    }
    return {
      announcements: (announcementsResult.data ?? []).map((post) => mapPost(post)),
      events: (eventsResult.data ?? []).map((event) => ({
        id: event.id,
        title: event.title,
        description: event.description,
        startsAt: event.starts_at ? iso(event.starts_at) : null,
        location: event.location,
        url: event.url,
      })),
    };
  }

  async listOverview(
    actor: CommunityActor,
    nowIso: string,
  ): Promise<CommunityOverview> {
    actorId(actor);
    const [announcementsResult, discussionsResult, eventsResult] =
      await Promise.all([
        this.db
          .from("community_posts")
          .select("id, title, body, kind, pinned, created_at, updated_at, author_id")
          .eq("kind", "announcement")
          .order("pinned", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(10),
        this.db
          .from("community_posts")
          .select("id, title, body, kind, pinned, created_at, updated_at, author_id")
          .eq("kind", "discussion")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(20),
        this.db
          .from("community_events")
          .select("id, title, description, starts_at, location, url, created_at")
          .gte("starts_at", nowIso)
          .order("starts_at", { ascending: true })
          .order("id", { ascending: true })
          .limit(5),
      ]);

    if (
      announcementsResult.error ||
      discussionsResult.error ||
      eventsResult.error
    ) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
    }

    const events: CommunityEvent[] = (eventsResult.data ?? []).map((event) => ({
      id: event.id,
      title: event.title,
      description: event.description,
      startsAt: event.starts_at ? iso(event.starts_at) : null,
      location: event.location,
      url: event.url,
    }));

    return {
      announcements: (announcementsResult.data ?? []).map((post) => mapPost(post)),
      discussions: (discussionsResult.data ?? []).map((post) => mapPost(post)),
      events,
    };
  }

  async getPost(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityPost | null> {
    actorId(actor);
    const id = requireCommunityUuid(postId);
    const { data: post, error } = await this.db
      .from("community_posts")
      .select("id, title, body, kind, pinned, created_at, updated_at, author_id")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
    }
    if (!post) return null;

    let authorName: string | null = null;
    if (post.author_id) {
      const { data: profile, error: profileError } = await this.db
        .from("profiles")
        .select("full_name, email")
        .eq("id", post.author_id)
        .maybeSingle();
      if (profileError) {
        throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
      }
      authorName = profileName(profile);
    }
    return mapPost(post, authorName);
  }

  async getThread(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityThread | null> {
    const post = await this.getPost(actor, postId);
    if (!post) return null;

    const { data: rawComments, error } = await this.db
      .from("community_comments")
      .select("id, body, created_at, author_id, post_id")
      .eq("post_id", post.id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    if (error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
    }

    const comments = rawComments ?? [];
    const authorIds = Array.from(
      new Set(
        comments
          .map((comment) => comment.author_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const profilesByAuthorId = new Map<string, string>();
    if (authorIds.length > 0) {
      const { data: profiles, error: profilesError } = await this.db
        .from("profiles")
        .select("id, full_name, email")
        .in("id", authorIds);
      if (profilesError) {
        throw new CommunityRepositoryError("COMMUNITY_SUPABASE_READ_FAILED");
      }
      for (const profile of profiles ?? []) {
        profilesByAuthorId.set(
          profile.id,
          profileName(profile) ?? "Member",
        );
      }
    }

    const mappedComments: CommunityComment[] = comments.map((comment) => ({
      id: comment.id,
      body: comment.body,
      createdAt: iso(comment.created_at),
      authorId: comment.author_id,
      authorName: comment.author_id
        ? (profilesByAuthorId.get(comment.author_id) ?? "Member")
        : "Member",
    }));
    return { post, comments: mappedComments };
  }

  async createDiscussion(
    actor: CommunityActor,
    command: CreateDiscussionCommand,
  ): Promise<string> {
    const userId = actorId(actor);
    const { data, error } = await this.db
      .from("community_posts")
      .insert({
        title: command.title,
        body: command.body,
        kind: "discussion",
        author_id: userId,
        pinned: false,
      })
      .select("id")
      .single();
    if (error || !data?.id) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    return data.id;
  }

  async addComment(
    actor: CommunityActor,
    command: AddCommentCommand,
  ): Promise<void> {
    const userId = actorId(actor);
    const postId = requireCommunityUuid(command.postId);
    const { error } = await this.db.from("community_comments").insert({
      post_id: postId,
      author_id: userId,
      body: command.body,
    });
    if (error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
  }

  async createAnnouncement(
    actor: CommunityActor,
    command: CreateAnnouncementCommand,
  ): Promise<string> {
    const { userId, context } = await this.requireAdmin(actor);
    const adminDb = this.createAdminDb();
    const { data, error } = await adminDb
      .from("community_posts")
      .insert({
        title: command.title,
        body: command.body,
        kind: "announcement",
        author_id: userId,
        pinned: command.pinned,
      })
      .select("id")
      .single();
    if (error || !data?.id) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    await adminDb.from("audit_logs").insert({
      action: "community.announcement.create",
      entity_type: "community_post",
      entity_id: data.id,
      actor_id: userId,
      actor_email: context.email,
      after: { title: command.title, pinned: command.pinned },
    });
    return data.id;
  }

  async createEvent(
    actor: CommunityActor,
    command: CreateEventCommand,
  ): Promise<string> {
    const { userId, context } = await this.requireAdmin(actor);
    const adminDb = this.createAdminDb();
    const { data, error } = await adminDb
      .from("community_events")
      .insert({
        title: command.title,
        description: command.description,
        starts_at: command.startsAt,
        location: command.location,
        url: command.url,
      })
      .select("id")
      .single();
    if (error || !data?.id) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    await adminDb.from("audit_logs").insert({
      action: "community.event.create",
      entity_type: "community_event",
      entity_id: data.id,
      actor_id: userId,
      actor_email: context.email,
      after: { title: command.title, starts_at: command.startsAt },
    });
    return data.id;
  }

  async deletePost(actor: CommunityActor, postId: string): Promise<boolean> {
    const id = requireCommunityUuid(postId);
    const { userId, context } = await this.requireAdmin(actor);
    const adminDb = this.createAdminDb();
    const existing = await adminDb
      .from("community_posts")
      .select("title, kind")
      .eq("id", id)
      .maybeSingle();
    if (existing.error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    if (!existing.data) return false;
    const deleted = await adminDb
      .from("community_posts")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (deleted.error || !deleted.data) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    await adminDb.from("audit_logs").insert({
      action: "community.post.delete",
      entity_type: "community_post",
      entity_id: id,
      actor_id: userId,
      actor_email: context.email,
      before: existing.data,
    });
    return true;
  }

  async deleteEvent(actor: CommunityActor, eventId: string): Promise<boolean> {
    const id = requireCommunityUuid(eventId);
    const { userId, context } = await this.requireAdmin(actor);
    const adminDb = this.createAdminDb();
    const existing = await adminDb
      .from("community_events")
      .select("title")
      .eq("id", id)
      .maybeSingle();
    if (existing.error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    if (!existing.data) return false;
    const deleted = await adminDb
      .from("community_events")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (deleted.error || !deleted.data) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    await adminDb.from("audit_logs").insert({
      action: "community.event.delete",
      entity_type: "community_event",
      entity_id: id,
      actor_id: userId,
      actor_email: context.email,
      before: existing.data,
    });
    return true;
  }

  async setPinned(
    actor: CommunityActor,
    postId: string,
    pinned: boolean,
  ): Promise<boolean> {
    const id = requireCommunityUuid(postId);
    const { userId, context } = await this.requireAdmin(actor);
    const adminDb = this.createAdminDb();
    const result = await adminDb
      .from("community_posts")
      .update({ pinned })
      .eq("id", id)
      .eq("kind", "announcement")
      .select("id")
      .maybeSingle();
    if (result.error) {
      throw new CommunityRepositoryError("COMMUNITY_SUPABASE_WRITE_FAILED");
    }
    if (!result.data) return false;
    await adminDb.from("audit_logs").insert({
      action: pinned ? "community.post.pin" : "community.post.unpin",
      entity_type: "community_post",
      entity_id: id,
      actor_id: userId,
      actor_email: context.email,
      after: { pinned },
    });
    return true;
  }
}
