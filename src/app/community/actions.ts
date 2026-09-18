"use server";

// Community server actions. A verified Supabase session supplies the actor;
// the provider-neutral repository keeps Supabase as the only write authority.
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { communityRepository } from "@/lib/community";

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

  try {
    const id = await communityRepository(supabase).createDiscussion(
      { userId: user.id },
      { title: trimmedTitle, body: trimmedBody },
    );
    revalidatePath("/community");
    return { ok: true, id };
  } catch {
    return { ok: false, error: "Something went wrong. Please try again." };
  }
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

  try {
    await communityRepository(supabase).addComment(
      { userId: user.id },
      { postId, body: trimmedBody },
    );
    revalidatePath(`/community/${postId}`);
    revalidatePath("/community");
    return { ok: true };
  } catch {
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}
