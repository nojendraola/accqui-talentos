// Community thread page — shows one post + its comments + an "Add comment"
// form. Server Component (Next 15). Params are async.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { CommentForm } from "@/components/community/CommentForm";
import { PublicNav } from "@/components/marketing/PublicNav";
import { buildMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

// Metadata depends on the post title, fetched at request time.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ postId: string }>;
}): Promise<Metadata> {
  const { postId } = await params;
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("community_posts")
    .select("title, body")
    .eq("id", postId)
    .maybeSingle();
  const title = data?.title ? `${data.title} — Community` : "Discussion";
  const description = data?.body
    ? data.body.slice(0, 160).replace(/\s+/g, " ").trim()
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

  // Fetch the post — RLS allows authenticated reads
  const { data: post, error: postError } = await supabase
    .from("community_posts")
    .select("id, title, body, kind, pinned, created_at, author_id")
    .eq("id", postId)
    .maybeSingle();

  if (postError) {
    console.error("community post read error:", postError);
  }

  if (!post) notFound();

  // Fetch the post author's display name from profiles
  let authorName: string | null = null;
  if (post.author_id) {
    const { data: authorProfile } = await supabase
      .from("profiles")
      .select("full_name, email")
      .eq("id", post.author_id)
      .maybeSingle();
    authorName = authorProfile?.full_name?.trim() || authorProfile?.email || null;
  }

  // Fetch comments with author profiles. Supabase doesn't support a direct
  // foreign-key join on auth.users → profiles here, so we fetch profiles
  // in a second query keyed by author_id.
  const { data: rawComments } = await supabase
    .from("community_comments")
    .select("id, body, created_at, author_id")
    .eq("post_id", postId)
    .order("created_at", { ascending: true });

  const comments = rawComments ?? [];

  // Resolve commenter names in one query
  const authorIds = Array.from(
    new Set(comments.map((c) => c.author_id).filter((id): id is string => Boolean(id))),
  );

  const profilesByAuthorId = new Map<string, string>();
  if (authorIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, full_name, email")
      .in("id", authorIds);
    for (const p of profiles ?? []) {
      profilesByAuthorId.set(p.id, p.full_name?.trim() || p.email || "Member");
    }
  }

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
              {authorName && <strong>{authorName}</strong>}
              <time dateTime={post.created_at ?? undefined}>{formatDate(post.created_at)}</time>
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
              const name = comment.author_id
                ? (profilesByAuthorId.get(comment.author_id) ?? "Member")
                : "Member";
              return (
                <div key={comment.id} className="play-comment">
                  <div className="play-comment__meta">
                    <span className="play-comment__author">{name}</span>
                    <time dateTime={comment.created_at ?? undefined}>
                      {formatDate(comment.created_at)}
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
              This is an announcement — replies aren&apos;t open on this post.
            </p>
          )}

        </div>
      </main>
    </div>
  );
}
