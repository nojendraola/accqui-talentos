// Community thread page — shows one post + its comments + an "Add comment"
// form. Server Component (Next 15). Params are async.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { CommentForm } from "@/components/community/CommentForm";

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
    .select("title")
    .eq("id", postId)
    .maybeSingle();
  return {
    title: data?.title ? `${data.title} — Community` : "Discussion",
  };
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
      <main
        className="flex-1 px-6 py-24 md:py-32 max-w-2xl mx-auto w-full"
        style={{ color: "var(--brand-ink)" }}
      >
        <div
          className="inline-block text-[11px] font-bold uppercase tracking-[0.22em] px-4 py-2 mb-8"
          style={{ background: "var(--brand-rust)", color: "var(--brand-cream)" }}
        >
          The community
        </div>
        <h1
          className="text-4xl md:text-6xl leading-[0.95] tracking-tight mb-6"
          style={{ fontFamily: "var(--font-dm-serif)" }}
        >
          This discussion is
          <br />
          <span className="italic" style={{ color: "var(--brand-rust)" }}>
            members only.
          </span>
        </h1>
        <p className="text-lg leading-relaxed mb-10" style={{ color: "var(--brand-ink)" }}>
          Sign in to read and join community discussions.
        </p>
        <Link
          href="/portal"
          className="inline-flex items-center px-7 py-4 text-xs font-bold uppercase tracking-[0.16em] transition-colors hover:bg-[var(--brand-rust)]"
          style={{ background: "var(--brand-ink)", color: "var(--brand-cream)" }}
        >
          Sign in to continue →
        </Link>
      </main>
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
    <main
      className="min-h-screen"
      style={{ background: "var(--brand-paper)", color: "var(--brand-ink)" }}
    >
      <div className="max-w-3xl mx-auto w-full px-6 py-14 md:py-20">

        {/* Back to community */}
        <Link
          href="/community"
          className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] mb-10 transition-colors hover:text-[var(--brand-rust)]"
          style={{ color: "var(--brand-gray)" }}
        >
          <span aria-hidden>←</span> Community
        </Link>

        {/* Post */}
        <article
          className="border-2 p-8 md:p-10 mb-12"
          style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
        >
          {isAnnouncement && (
            <div
              className="text-[10px] font-bold uppercase tracking-[0.2em] mb-3"
              style={{ color: "var(--brand-ochre)" }}
            >
              Announcement{post.pinned ? " · Pinned" : ""}
            </div>
          )}
          <h1
            className="text-3xl md:text-5xl leading-[1.0] tracking-tight mb-5"
            style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
          >
            {post.title}
          </h1>
          {post.body && (
            <div
              className="text-base md:text-lg leading-relaxed whitespace-pre-wrap mb-6"
              style={{ color: "var(--brand-gray)" }}
            >
              {post.body}
            </div>
          )}
          <div
            className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] pt-4 border-t"
            style={{ color: "var(--brand-gray)", borderColor: "var(--brand-paper-2)" }}
          >
            {authorName && <span>{authorName}</span>}
            {authorName && <span aria-hidden>·</span>}
            <time dateTime={post.created_at}>{formatDate(post.created_at)}</time>
          </div>
        </article>

        {/* Comments */}
        <section aria-label="Comments">
          <div
            className="text-[11px] font-bold uppercase tracking-[0.22em] flex items-center gap-3 mb-6"
            style={{ color: "var(--brand-rust)" }}
          >
            <span aria-hidden className="inline-block w-12 h-[2px]" style={{ background: "var(--brand-rust)" }} />
            {comments.length === 0
              ? "No replies yet"
              : `${comments.length} ${comments.length === 1 ? "reply" : "replies"}`}
          </div>

          {comments.length > 0 && (
            <ul className="flex flex-col gap-4 mb-10">
              {comments.map((comment) => {
                const name = comment.author_id
                  ? (profilesByAuthorId.get(comment.author_id) ?? "Member")
                  : "Member";
                return (
                  <li
                    key={comment.id}
                    className="border-2 p-5 md:p-6"
                    style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
                  >
                    <div
                      className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] mb-3"
                      style={{ color: "var(--brand-rust)" }}
                    >
                      <span className="font-bold">{name}</span>
                      <span aria-hidden>·</span>
                      <time dateTime={comment.created_at}>{formatDate(comment.created_at)}</time>
                    </div>
                    <p className="text-base leading-relaxed whitespace-pre-wrap" style={{ color: "var(--brand-ink)" }}>
                      {comment.body}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Add comment form — only available for discussions */}
          {!isAnnouncement && (
            <div
              className="border-2 p-6 md:p-7"
              style={{ borderColor: "var(--brand-ink)", background: "var(--brand-cream)" }}
            >
              <h2
                className="text-2xl mb-4"
                style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
              >
                Add a reply
              </h2>
              <CommentForm postId={postId} />
            </div>
          )}

          {isAnnouncement && (
            <p className="text-sm mt-2" style={{ color: "var(--brand-gray)" }}>
              This is an announcement — replies aren&apos;t open on this post.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
