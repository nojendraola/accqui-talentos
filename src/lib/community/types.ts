import "server-only";

export type CommunityActor = Readonly<{
  /** UUID obtained from the server-verified browser session. */
  userId: string;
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

export type CreateDiscussionCommand = Readonly<{
  title: string;
  body: string;
}>;

export type AddCommentCommand = Readonly<{
  postId: string;
  body: string;
}>;

export interface CommunityRepository {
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
}

export type BetaTesterLevel =
  | "bronze"
  | "silver"
  | "gold"
  | "founding_tester";
