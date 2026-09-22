import "server-only";

import type {
  AddCommentCommand,
  CommunityAdminContext,
  CommunityAdminOverview,
  CommunityActor,
  CommunityOverview,
  CommunityPost,
  CommunityRepository,
  CommunityThread,
  CreateAnnouncementCommand,
  CreateDiscussionCommand,
  CreateEventCommand,
} from "@/lib/community/types";

export type CommunityShadowOperation =
  | "admin_context"
  | "admin_overview"
  | "overview"
  | "post"
  | "thread";
export type CommunityShadowStatus = "MATCH" | "MISMATCH" | "SHADOW_ERROR";
export type CommunityShadowEvent = Readonly<{
  domain: "community";
  operation: CommunityShadowOperation;
  authoritativeProvider: "SUPABASE";
  shadowProvider: "CLOUD_SQL";
  status: CommunityShadowStatus;
}>;

export type CommunityShadowObserver = (event: CommunityShadowEvent) => void;

function defaultObserver(event: CommunityShadowEvent): void {
  // The event vocabulary is intentionally closed and carries no actor, row,
  // object, URL, error or request data.
  console.info("[community-shadow]", event);
}

function equivalent(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Supabase always determines the user-visible result. Cloud SQL is read-only
 * observation: a mismatch or outage is recorded without becoming a fallback.
 */
export class ShadowReadCommunityRepository implements CommunityRepository {
  constructor(
    private readonly authoritative: CommunityRepository,
    private readonly shadow: CommunityRepository,
    private readonly observe: CommunityShadowObserver = defaultObserver,
  ) {}

  async getAdminContext(
    actor: CommunityActor,
  ): Promise<CommunityAdminContext | null> {
    const authoritative = await this.authoritative.getAdminContext(actor);
    await this.compare(
      "admin_context",
      authoritative,
      () => this.shadow.getAdminContext(actor),
    );
    return authoritative;
  }

  async listAdminOverview(
    actor: CommunityActor,
  ): Promise<CommunityAdminOverview> {
    const authoritative = await this.authoritative.listAdminOverview(actor);
    await this.compare(
      "admin_overview",
      authoritative,
      () => this.shadow.listAdminOverview(actor),
    );
    return authoritative;
  }

  async listOverview(
    actor: CommunityActor,
    nowIso: string,
  ): Promise<CommunityOverview> {
    const authoritative = await this.authoritative.listOverview(actor, nowIso);
    await this.compare(
      "overview",
      authoritative,
      () => this.shadow.listOverview(actor, nowIso),
    );
    return authoritative;
  }

  async getPost(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityPost | null> {
    const authoritative = await this.authoritative.getPost(actor, postId);
    await this.compare(
      "post",
      authoritative,
      () => this.shadow.getPost(actor, postId),
    );
    return authoritative;
  }

  async getThread(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityThread | null> {
    const authoritative = await this.authoritative.getThread(actor, postId);
    await this.compare(
      "thread",
      authoritative,
      () => this.shadow.getThread(actor, postId),
    );
    return authoritative;
  }

  createDiscussion(
    actor: CommunityActor,
    command: CreateDiscussionCommand,
  ): Promise<string> {
    return this.authoritative.createDiscussion(actor, command);
  }

  addComment(actor: CommunityActor, command: AddCommentCommand): Promise<void> {
    return this.authoritative.addComment(actor, command);
  }

  createAnnouncement(
    actor: CommunityActor,
    command: CreateAnnouncementCommand,
  ): Promise<string> {
    return this.authoritative.createAnnouncement(actor, command);
  }

  createEvent(
    actor: CommunityActor,
    command: CreateEventCommand,
  ): Promise<string> {
    return this.authoritative.createEvent(actor, command);
  }

  deletePost(actor: CommunityActor, postId: string): Promise<boolean> {
    return this.authoritative.deletePost(actor, postId);
  }

  deleteEvent(actor: CommunityActor, eventId: string): Promise<boolean> {
    return this.authoritative.deleteEvent(actor, eventId);
  }

  setPinned(
    actor: CommunityActor,
    postId: string,
    pinned: boolean,
  ): Promise<boolean> {
    return this.authoritative.setPinned(actor, postId, pinned);
  }

  private async compare<T>(
    operation: CommunityShadowOperation,
    authoritative: T,
    loadShadow: () => Promise<T>,
  ): Promise<void> {
    let status: CommunityShadowStatus;
    try {
      status = equivalent(authoritative, await loadShadow())
        ? "MATCH"
        : "MISMATCH";
    } catch {
      status = "SHADOW_ERROR";
    }
    this.observe({
      domain: "community",
      operation,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
      status,
    });
  }
}
