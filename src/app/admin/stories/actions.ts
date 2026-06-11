"use server";

// Loop memory for the stories queue — the two timestamps that show the
// "a person reads every story" promise being kept (read_at), and that
// storytellers who left an email heard back (replied_at).
//
// Deliberately the ONLY writes this surface has: the stories themselves
// stay read-only testimony. Both actions set their timestamp once — a
// second click is a no-op, never an overwrite, so the dates stay honest.
//
// Both take FormData (hidden storyId input) so the page can wire them as
// plain <form action={...}> posts from a Server Component — no client JS.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function markStoryRead(formData: FormData): Promise<void> {
  const admin = await requireAdmin();

  const storyId = String(formData.get("storyId") ?? "");
  if (!storyId) throw new Error("Missing story id.");

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("story_submissions")
    .select("read_at")
    .eq("id", storyId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Story not found.");

  // Set once — the first read date is the truthful one.
  if (current.read_at) return;

  const readAt = new Date().toISOString();
  const { error: updateErr } = await db
    .from("story_submissions")
    .update({ read_at: readAt })
    .eq("id", storyId)
    .is("read_at", null); // belt-and-braces: never overwrite a prior date
  if (updateErr) throw new Error(updateErr.message);

  // Audit log — best effort (same pattern as admin/bugs/actions.ts).
  await db.from("audit_logs").insert({
    action: "story.read",
    entity_type: "story_submission",
    entity_id: storyId,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { read_at: null },
    after: { read_at: readAt },
  });

  revalidatePath("/admin/stories");
}

export async function markStoryReplied(formData: FormData): Promise<void> {
  const admin = await requireAdmin();

  const storyId = String(formData.get("storyId") ?? "");
  if (!storyId) throw new Error("Missing story id.");

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("story_submissions")
    .select("replied_at, email")
    .eq("id", storyId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Story not found.");

  // "Replied" only means something when there was an address to reply to.
  // The page only renders the button for rows with an email; this guard
  // covers anyone calling the action directly.
  if (!current.email) {
    throw new Error(
      "This story was shared without an email — there is nobody to reply to.",
    );
  }

  if (current.replied_at) return;

  const repliedAt = new Date().toISOString();
  const { error: updateErr } = await db
    .from("story_submissions")
    .update({ replied_at: repliedAt })
    .eq("id", storyId)
    .is("replied_at", null);
  if (updateErr) throw new Error(updateErr.message);

  await db.from("audit_logs").insert({
    action: "story.replied",
    entity_type: "story_submission",
    entity_id: storyId,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { replied_at: null },
    after: { replied_at: repliedAt },
  });

  revalidatePath("/admin/stories");
}
