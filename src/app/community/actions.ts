"use server";

// Community server actions.
// Member writes (discussions, comments) use supabaseServer() so auth.uid() is
// set in the session — this is what RLS checks against. Admin writes use
// supabaseAdmin() after requireAdmin(), defined in admin/community/actions.ts.
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

type ActionResult<T = undefined> = T extends undefined
  ? { ok: true; error?: never } | { ok: false; error: string }
  : { ok: true; id: T; error?: never } | { ok: false; error: string };

// ── createDiscussion ────────────────────────────────────────────────────────
// Inserts a discussion post as the currently signed-in user.
// RLS: kind='discussion', author_id = auth.uid() — must use session client.
export async function createDiscussion(
  title: string,
  body: string,
): Promise<ActionResult<string>> {
  const supabase = await supabaseServer();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "You need to be signed in to start a discussion." };
  }

  const trimmedTitle = title.trim();
  const trimmedBody = body.trim();

  if (!trimmedTitle || trimmedTitle.length < 1) {
    return { ok: false, error: "A title is required." };
  }
  if (trimmedTitle.length > 200) {
    return { ok: false, error: "Title must be 200 characters or fewer." };
  }
  if (!trimmedBody || trimmedBody.length < 1) {
    return { ok: false, error: "A body is required." };
  }
  if (trimmedBody.length > 10000) {
    return { ok: false, error: "Posts must be 10,000 characters or fewer." };
  }

  const { data, error } = await supabase
    .from("community_posts")
    .insert({
      title: trimmedTitle,
      body: trimmedBody,
      kind: "discussion",
      author_id: user.id,
      pinned: false,
    })
    .select("id")
    .single();

  if (error) {
    console.error("createDiscussion error:", error);
    return { ok: false, error: "Something went wrong — please try again." };
  }

  revalidatePath("/community");
  return { ok: true, id: data.id };
}

// ── addComment ──────────────────────────────────────────────────────────────
// Inserts a comment on an existing post as the currently signed-in user.
// RLS: author_id = auth.uid() — must use session client.
export async function addComment(
  postId: string,
  body: string,
): Promise<ActionResult> {
  const supabase = await supabaseServer();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "You need to be signed in to leave a comment." };
  }

  const trimmedBody = body.trim();

  if (!trimmedBody || trimmedBody.length < 1) {
    return { ok: false, error: "A comment body is required." };
  }
  if (trimmedBody.length > 4000) {
    return { ok: false, error: "Comments must be 4,000 characters or fewer." };
  }

  const { error } = await supabase
    .from("community_comments")
    .insert({
      post_id: postId,
      author_id: user.id,
      body: trimmedBody,
    });

  if (error) {
    console.error("addComment error:", error);
    return { ok: false, error: "Something went wrong — please try again." };
  }

  revalidatePath(`/community/${postId}`);
  revalidatePath("/community");
  return { ok: true };
}
