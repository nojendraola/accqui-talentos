import "server-only";

export type CommunityActor = Readonly<{
  /** UUID obtained from the server-verified browser session. */
  userId: string;
}>;

export type CommunityAdminRole = "admin" | "super_admin";

export type CommunityAdminContext = Readonly<{
  email: string;
  role: CommunityAdminRole;
}>;

export type CommunityPostKind = "announcement" | "discussion";

export type CommunityPost = Readonly<{
  id: string;
  title: string;
  body: string | null;
  kind: CommunityPostKind;
  pinned: boolean;
  createdAt: string;
  authorId: string | null;
  authorName: string | null;
}>;

export type CommunityComment = Readonly<{
  id: string;
  body: string;
  createdAt: string;
  authorId: string | null;
  authorName: string;
}>;

export type CommunityEvent = Readonly<{
  id: string;
  title: string;
  description: string | null;
  startsAt: string | null;
  location: string | null;
  url: string | null;
}>;

export type CommunityOverview = Readonly<{
  announcements: readonly CommunityPost[];
  discussions: readonly CommunityPost[];
  events: readonly CommunityEvent[];
}>;

export type CommunityThread = Readonly<{
  post: CommunityPost;
  comments: readonly CommunityComment[];
}>;

export type CommunityAdminOverview = Readonly<{
  announcements: readonly CommunityPost[];
  events: readonly CommunityEvent[];
}>;

export type CreateDiscussionCommand = Readonly<{
  title: string;
  body: string;
}>;

export type AddCommentCommand = Readonly<{
  postId: string;
  body: string;
}>;

export type CreateAnnouncementCommand = Readonly<{
  title: string;
  body: string;
  pinned: boolean;
}>;

export type CreateEventCommand = Readonly<{
  title: string;
  description: string | null;
  startsAt: string | null;
  location: string | null;
  url: string | null;
}>;

export interface CommunityRepository {
  getAdminContext(
    actor: CommunityActor,
  ): Promise<CommunityAdminContext | null>;
  listAdminOverview(
    actor: CommunityActor,
  ): Promise<CommunityAdminOverview>;
  listOverview(
    actor: CommunityActor,
    nowIso: string,
  ): Promise<CommunityOverview>;
  getPost(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityPost | null>;
  getThread(
    actor: CommunityActor,
    postId: string,
  ): Promise<CommunityThread | null>;
  createDiscussion(
    actor: CommunityActor,
    command: CreateDiscussionCommand,
  ): Promise<string>;
  addComment(actor: CommunityActor, command: AddCommentCommand): Promise<void>;
  createAnnouncement(
    actor: CommunityActor,
    command: CreateAnnouncementCommand,
  ): Promise<string>;
  createEvent(
    actor: CommunityActor,
    command: CreateEventCommand,
  ): Promise<string>;
  deletePost(actor: CommunityActor, postId: string): Promise<boolean>;
  deleteEvent(actor: CommunityActor, eventId: string): Promise<boolean>;
  setPinned(
    actor: CommunityActor,
    postId: string,
    pinned: boolean,
  ): Promise<boolean>;
}

export type BetaTesterLevel =
  | "bronze"
  | "silver"
  | "gold"
  | "founding_tester";
