// Community thread page — shows one post + its comments + an "Add comment"
// form. Server Component (Next 15). Params are async.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { CommentForm } from "@/components/community/CommentForm";
import { PublicNav } from "@/components/marketing/PublicNav";
import { buildMetadata } from "@/lib/seo";
import { communityRepository } from "@/lib/community";

export const dynamic = "force-dynamic";

// Metadata depends on the post title, fetched at request time.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ postId: string }>;
}): Promise<Metadata> {
  const { postId } = await params;
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const post = user
    ? await communityRepository(supabase)
        .getPost({ userId: user.id }, postId)
        .catch(() => null)
    : null;
  const title = post?.title ? `${post.title}: Community` : "Discussion";
  const description = post?.body
    ? post.body.slice(0, 160).replace(/\s+/g, " ").trim()
    : "An Accqui community discussion.";
  return buildMetadata({
    title,
    description,
    path: `/community/${postId}`,
  });
}

function formatDate(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export default async function CommunityPostPage({
  params,
}: {
  params: Promise<{ postId: string }>;
}) {
  const { postId } = await params;
  const supabase = await supabaseServer();

  // Check session — RLS requires authentication
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Redirect via the signed-out prompt pattern (mirror portal)
    return (
      <div className="dsgn-play">
        <a href="#main" className="play-skip">
          Skip to content
        </a>
        <PublicNav />
        <main id="main" className="play-thread">
          <div className="play-thread__container">
            <div className="play-card play-card--muted">
              <p className="play-eyebrow">The community</p>
              <h1 className="play-thread__post-title">
                This discussion is{" "}
                <em>members only.</em>
              </h1>
              <p style={{ fontSize: "17px", lineHeight: 1.55, color: "var(--muted)", marginBottom: "24px" }}>
                Sign in to read and join community discussions.
              </p>
              <Link href={`/auth/signin?next=/community/${postId}`} className="play-btn play-btn-primary">
                Sign in to continue →
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const thread = await communityRepository(supabase)
    .getThread({ userId: user.id }, postId)
    .catch(() => null);
  if (!thread) notFound();
  const { post, comments } = thread;

  const isAnnouncement = post.kind === "announcement";

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">
        Skip to content
      </a>
      <PublicNav signInLabel="Portal" signInHref="/portal" />
      <main id="main" className="play-thread">
        <div className="play-thread__container">

          {/* Back to community */}
          <Link className="play-thread__back" href="/community">
            ← Community
          </Link>

          {/* Post */}
          <article className="play-thread__post">
            <div className="play-thread__post-meta">
              {post.authorName && <strong>{post.authorName}</strong>}
              <time dateTime={post.createdAt}>{formatDate(post.createdAt)}</time>
              {isAnnouncement && (
                <span className="play-status play-status--open">
                  Announcement{post.pinned ? " · Pinned" : ""}
                </span>
              )}
              {!isAnnouncement && post.pinned && (
                <span className="play-status play-status--triaged">Pinned</span>
              )}
            </div>
            <h1 className="play-thread__post-title">{post.title}</h1>
            {post.body && (
              <div className="play-thread__post-body">
                {post.body.split("\n").map((line, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: stable ordered paragraphs from static body text
                  <p key={i}>{line}</p>
                ))}
              </div>
            )}
          </article>

          {/* Comments */}
          <section aria-label="Comments" className="play-comments">
            <p className="play-comments__heading">
              {comments.length === 0
                ? "No replies yet"
                : `${comments.length} ${comments.length === 1 ? "reply" : "replies"}`}
            </p>

            {comments.map((comment) => {
              return (
                <div key={comment.id} className="play-comment">
                  <div className="play-comment__meta">
                    <span className="play-comment__author">{comment.authorName}</span>
                    <time dateTime={comment.createdAt}>
                      {formatDate(comment.createdAt)}
                    </time>
                  </div>
                  <p className="play-comment__body">{comment.body}</p>
                </div>
              );
            })}
          </section>

          {/* Add comment form — only available for discussions */}
          {!isAnnouncement && (
            <div className="play-thread__new">
              <h2 className="play-thread__new-title">Add a reply</h2>
              <CommentForm postId={postId} />
            </div>
          )}

          {isAnnouncement && (
            <p style={{ fontSize: "14px", color: "var(--muted)" }}>
              This is an announcement. Replies aren&apos;t open on this post.
            </p>
          )}

        </div>
      </main>
    </div>
  );
}
