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
//
// The founder's working layer (themes, note, insight flag, archive) sits
// ALONGSIDE these — it never touches the renter's words. Those operational
// fields are typed-argument actions called from the StoryOpsControls client
// island, and each writes an audit row via logAudit (src/lib/audit.ts).
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";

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

// ── The founder's working layer ──────────────────────────────────────────
//
// These never edit the story text — they write only the operational columns
// (themes, founder_note, insight_candidate, archived_at) the founder uses to
// triage. Typed-argument actions (called from the StoryOpsControls client
// island), each guarded by requireAdmin and audited via logAudit.

// Keep the set small and intentional. Free-text additions are allowed too,
// but we cap stored values so a stray paste can't bloat the column.
const MAX_THEMES = 24;
const MAX_THEME_LEN = 60;

/** Replace a story's theme tags. Empty array clears them. */
export async function setStoryThemes(
  storyId: string,
  themes: string[],
): Promise<{ themes: string[] }> {
  const admin = await requireAdmin();
  if (!storyId) throw new Error("Missing story id.");

  // Normalise: trim, drop blanks, cap length, de-duplicate, cap count.
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of themes ?? []) {
    const t = String(raw).trim().slice(0, MAX_THEME_LEN);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(t);
    if (clean.length >= MAX_THEMES) break;
  }

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("story_submissions")
    .select("themes")
    .eq("id", storyId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Story not found.");

  const { error: updateErr } = await db
    .from("story_submissions")
    .update({ themes: clean })
    .eq("id", storyId);
  if (updateErr) throw new Error(updateErr.message);

  await logAudit({
    action: "story.themes",
    entityType: "story_submission",
    entityId: storyId,
    actorId: admin.userId,
    actorEmail: admin.email,
    before: { themes: current.themes ?? [] },
    after: { themes: clean },
  });

  revalidatePath("/admin/stories");
  return { themes: clean };
}

/** Save (or clear) the founder's private note on a story. */
export async function setStoryFounderNote(
  storyId: string,
  note: string,
): Promise<{ savedAt: string }> {
  const admin = await requireAdmin();
  if (!storyId) throw new Error("Missing story id.");

  // Empty/whitespace clears the note rather than storing "  ".
  const trimmed = note.trim();
  const value = trimmed.length ? trimmed : null;

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("story_submissions")
    .select("founder_note")
    .eq("id", storyId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Story not found.");

  const { error: updateErr } = await db
    .from("story_submissions")
    .update({ founder_note: value })
    .eq("id", storyId);
  if (updateErr) throw new Error(updateErr.message);

  await logAudit({
    action: "story.note",
    entityType: "story_submission",
    entityId: storyId,
    actorId: admin.userId,
    actorEmail: admin.email,
    // Don't fold the note text into the audit row — it can carry the
    // renter's email or other detail; record only that it changed.
    before: { had_note: Boolean(current.founder_note) },
    after: { had_note: value !== null },
  });

  revalidatePath("/admin/stories");
  return { savedAt: new Date().toISOString() };
}

/** Flip the "insight candidate" flag to an explicit value. */
export async function toggleStoryInsightCandidate(
  storyId: string,
  next: boolean,
): Promise<{ insightCandidate: boolean }> {
  const admin = await requireAdmin();
  if (!storyId) throw new Error("Missing story id.");

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("story_submissions")
    .select("insight_candidate")
    .eq("id", storyId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Story not found.");

  const { error: updateErr } = await db
    .from("story_submissions")
    .update({ insight_candidate: next })
    .eq("id", storyId);
  if (updateErr) throw new Error(updateErr.message);

  await logAudit({
    action: "story.insight",
    entityType: "story_submission",
    entityId: storyId,
    actorId: admin.userId,
    actorEmail: admin.email,
    before: { insight_candidate: current.insight_candidate },
    after: { insight_candidate: next },
  });

  revalidatePath("/admin/stories");
  return { insightCandidate: next };
}

/** Archive a story — removes it from the main queue into the collapsed
 *  Archived section. Set-once semantics: re-archiving keeps the first date. */
export async function archiveStory(
  storyId: string,
): Promise<{ archivedAt: string }> {
  const admin = await requireAdmin();
  if (!storyId) throw new Error("Missing story id.");

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("story_submissions")
    .select("archived_at")
    .eq("id", storyId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Story not found.");

  // Already archived — return the existing date untouched.
  if (current.archived_at) return { archivedAt: current.archived_at };

  const archivedAt = new Date().toISOString();
  const { error: updateErr } = await db
    .from("story_submissions")
    .update({ archived_at: archivedAt })
    .eq("id", storyId)
    .is("archived_at", null); // never overwrite a prior archive date
  if (updateErr) throw new Error(updateErr.message);

  await logAudit({
    action: "story.archived",
    entityType: "story_submission",
    entityId: storyId,
    actorId: admin.userId,
    actorEmail: admin.email,
    before: { archived_at: null },
    after: { archived_at: archivedAt },
  });

  revalidatePath("/admin/stories");
  return { archivedAt };
}

/** Restore an archived story to the main queue (clears archived_at). */
export async function unarchiveStory(
  storyId: string,
): Promise<{ archivedAt: null }> {
  const admin = await requireAdmin();
  if (!storyId) throw new Error("Missing story id.");

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("story_submissions")
    .select("archived_at")
    .eq("id", storyId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Story not found.");

  if (!current.archived_at) return { archivedAt: null };

  const { error: updateErr } = await db
    .from("story_submissions")
    .update({ archived_at: null })
    .eq("id", storyId);
  if (updateErr) throw new Error(updateErr.message);

  await logAudit({
    action: "story.archived",
    entityType: "story_submission",
    entityId: storyId,
    actorId: admin.userId,
    actorEmail: admin.email,
    before: { archived_at: current.archived_at },
    after: { archived_at: null },
  });

  revalidatePath("/admin/stories");
  return { archivedAt: null };
}
