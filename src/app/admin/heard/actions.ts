"use server";

// Server actions for "What we heard" (Workstream B) — the editions framework.
//
// An edition is the founder's honest write-up of what renters' stories taught
// us, in five plain sections. Nothing here fabricates content: every field is
// whatever a human typed, and an edition only goes public when the founder
// explicitly publishes it.
//
// Write actions, all gated by requireAdmin, each writing an audit_logs row via
// logAudit:
//   createEdition()                       — mint the next draft (number = max+1)
//   saveEdition(id, fields)               — save the five sections + meta as draft
//   publishEdition(id)                    — validate, set status published + date
//   unpublishEdition(id)                  — back to draft (the public page drops it)
//   setEditionForStory(storyId, editionId|null) — file a candidate story under
//                                                  an edition (or unfile it)
//   sendEditionToOptIns(editionId)        — SEPARATE, explicit, published-only;
//                                            queues ONE email-outbox batch for
//                                            distinct storytellers who set
//                                            wants_updates. Never automatic.
//
// Reads use supabaseAdmin (service role) so admins can see story CONTENT in the
// candidate pool; the /admin layout gates the tree and the pages re-check
// authorizeAdmin since these reads bypass RLS.

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { enqueueBatch } from "@/lib/email/outbox";

function getOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "https://accqui.com"
  );
}

export interface EditionActionResult {
  ok: boolean;
  message: string;
}

// The five sections plus the meta a draft carries. Every field is optional and
// honest — a half-written draft is fine; only publish enforces the minimum.
export interface EditionFields {
  title: string;
  /** Honest count the founder enters — how many stories this is drawn from. */
  story_count: number | null;
  what_renters_told_us: string;
  what_surprised_us: string;
  recurring_themes: string;
  what_changed_thinking: string;
  what_next: string;
}

// ─── Create ──────────────────────────────────────────────────────────────────

/** Mint the next draft edition: number = max(number)+1, or 1 for the first.
 *  Returns the new id so the caller can navigate straight into the editor. */
export async function createEdition(): Promise<
  EditionActionResult & { id?: string }
> {
  const ctx = await requireAdmin();
  const admin = supabaseAdmin();

  // Highest existing number — there may be none yet (the honest first state).
  const { data: top, error: readErr } = await admin
    .from("heard_editions")
    .select("number")
    .order("number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (readErr) {
    console.error("[heard] createEdition read failed:", readErr.message);
    return { ok: false, message: "Couldn't read existing editions. Try again." };
  }

  const nextNumber = (top?.number ?? 0) + 1;

  const { data: row, error: insertErr } = await admin
    .from("heard_editions")
    .insert({
      number: nextNumber,
      title: `Edition ${nextNumber}`,
      status: "draft",
    })
    .select("id")
    .single();
  if (insertErr || !row) {
    console.error("[heard] createEdition insert failed:", insertErr?.message);
    return { ok: false, message: "Couldn't create the edition. Try again." };
  }

  await logAudit({
    action: "heard_edition_create",
    entityType: "heard_edition",
    entityId: row.id,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { number: nextNumber },
  });

  revalidatePath("/admin/heard");
  return { ok: true, message: `Edition ${nextNumber} created.`, id: row.id };
}

// ─── Save draft ──────────────────────────────────────────────────────────────

/** Save the five sections + meta. Pure content edit — never changes status,
 *  so saving a published edition keeps it published (the founder can correct a
 *  typo without unpublishing). */
export async function saveEdition(
  id: string,
  fields: EditionFields,
): Promise<EditionActionResult> {
  const ctx = await requireAdmin();
  if (!id || typeof id !== "string") {
    return { ok: false, message: "Bad edition id." };
  }

  const admin = supabaseAdmin();

  const title = (fields.title ?? "").trim();
  if (!title) {
    return { ok: false, message: "An edition needs a title." };
  }

  // story_count is the honest count the founder enters; clamp to a sane
  // non-negative integer, or null when left blank.
  let storyCount: number | null = null;
  if (fields.story_count != null && !Number.isNaN(fields.story_count)) {
    storyCount = Math.max(0, Math.floor(fields.story_count));
  }

  const { error } = await admin
    .from("heard_editions")
    .update({
      title,
      story_count: storyCount,
      what_renters_told_us: fields.what_renters_told_us?.trim() || null,
      what_surprised_us: fields.what_surprised_us?.trim() || null,
      recurring_themes: fields.recurring_themes?.trim() || null,
      what_changed_thinking: fields.what_changed_thinking?.trim() || null,
      what_next: fields.what_next?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) {
    console.error("[heard] saveEdition failed:", error.message);
    return { ok: false, message: "Couldn't save. Please try again." };
  }

  await logAudit({
    action: "heard_edition_save",
    entityType: "heard_edition",
    entityId: id,
    actorId: ctx.userId,
    actorEmail: ctx.email,
  });

  revalidatePath("/admin/heard");
  revalidatePath(`/admin/heard/${id}`);
  revalidatePath("/heard");
  return { ok: true, message: "Saved." };
}

// ─── Publish / unpublish ─────────────────────────────────────────────────────

/** Publish an edition. The minimum bar for a public edition is that the two
 *  load-bearing sections are non-empty: what renters told us, and what we're
 *  doing next. Below that bar there is nothing honest to show, so we refuse. */
export async function publishEdition(
  id: string,
): Promise<EditionActionResult> {
  const ctx = await requireAdmin();
  if (!id || typeof id !== "string") {
    return { ok: false, message: "Bad edition id." };
  }

  const admin = supabaseAdmin();

  const { data: edition, error: readErr } = await admin
    .from("heard_editions")
    .select("id, status, what_renters_told_us, what_next")
    .eq("id", id)
    .maybeSingle();
  if (readErr) {
    console.error("[heard] publishEdition read failed:", readErr.message);
    return { ok: false, message: "Couldn't read the edition. Try again." };
  }
  if (!edition) return { ok: false, message: "Edition not found." };

  if (!edition.what_renters_told_us?.trim() || !edition.what_next?.trim()) {
    return {
      ok: false,
      message:
        "Before publishing, write at least “What renters told us” and “What we're doing next”.",
    };
  }

  if (edition.status === "published") {
    return { ok: true, message: "This edition is already published." };
  }

  const publishedAt = new Date().toISOString();
  const { error } = await admin
    .from("heard_editions")
    .update({
      status: "published",
      published_at: publishedAt,
      updated_at: publishedAt,
    })
    .eq("id", id);
  if (error) {
    console.error("[heard] publishEdition failed:", error.message);
    return { ok: false, message: "Couldn't publish. Please try again." };
  }

  await logAudit({
    action: "heard_edition_publish",
    entityType: "heard_edition",
    entityId: id,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    before: { status: edition.status },
    after: { status: "published", published_at: publishedAt },
  });

  revalidatePath("/admin/heard");
  revalidatePath(`/admin/heard/${id}`);
  revalidatePath("/heard");
  return { ok: true, message: "Published. It's live on /heard." };
}

/** Take an edition back to draft. The public page drops it immediately —
 *  published_at is kept as the record of when it first went live. */
export async function unpublishEdition(
  id: string,
): Promise<EditionActionResult> {
  const ctx = await requireAdmin();
  if (!id || typeof id !== "string") {
    return { ok: false, message: "Bad edition id." };
  }

  const admin = supabaseAdmin();

  const { data: edition, error: readErr } = await admin
    .from("heard_editions")
    .select("status")
    .eq("id", id)
    .maybeSingle();
  if (readErr) {
    console.error("[heard] unpublishEdition read failed:", readErr.message);
    return { ok: false, message: "Couldn't read the edition. Try again." };
  }
  if (!edition) return { ok: false, message: "Edition not found." };
  if (edition.status !== "published") {
    return { ok: true, message: "This edition is already a draft." };
  }

  const { error } = await admin
    .from("heard_editions")
    .update({ status: "draft", updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) {
    console.error("[heard] unpublishEdition failed:", error.message);
    return { ok: false, message: "Couldn't unpublish. Please try again." };
  }

  await logAudit({
    action: "heard_edition_unpublish",
    entityType: "heard_edition",
    entityId: id,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    before: { status: "published" },
    after: { status: "draft" },
  });

  revalidatePath("/admin/heard");
  revalidatePath(`/admin/heard/${id}`);
  revalidatePath("/heard");
  return { ok: true, message: "Back to draft. It's no longer on /heard." };
}

// ─── File a candidate story under an edition ────────────────────────────────

/** Set (or clear, with null) which edition a candidate story is drawn from.
 *  Writes story_submissions.included_in_edition_id — a way for the founder to
 *  track what fed each edition. Never alters the story's content. */
export async function setEditionForStory(
  storyId: string,
  editionId: string | null,
): Promise<EditionActionResult> {
  const ctx = await requireAdmin();
  if (!storyId || typeof storyId !== "string") {
    return { ok: false, message: "Bad story id." };
  }

  const admin = supabaseAdmin();

  // If filing under an edition, the edition must exist (FK would catch it, but
  // a clear message beats a constraint error).
  if (editionId) {
    const { data: edition } = await admin
      .from("heard_editions")
      .select("id")
      .eq("id", editionId)
      .maybeSingle();
    if (!edition) return { ok: false, message: "That edition no longer exists." };
  }

  const { error } = await admin
    .from("story_submissions")
    .update({ included_in_edition_id: editionId })
    .eq("id", storyId);
  if (error) {
    console.error("[heard] setEditionForStory failed:", error.message);
    return { ok: false, message: "Couldn't update. Please try again." };
  }

  await logAudit({
    action: "heard_story_edition_set",
    entityType: "story_submission",
    entityId: storyId,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: { included_in_edition_id: editionId },
  });

  revalidatePath("/admin/heard");
  if (editionId) revalidatePath(`/admin/heard/${editionId}`);
  return {
    ok: true,
    message: editionId ? "Filed under this edition." : "Unfiled.",
  };
}

// ─── Read helper: opt-in audience size ──────────────────────────────────────

/** Distinct count of storytellers who asked to hear what we learn — drives the
 *  "This will email N people…" confirm. Returns null on read failure so the UI
 *  shows "—" rather than implying a confident zero. */
export async function getOptInCount(): Promise<number | null> {
  await requireAdmin();
  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("story_submissions")
    .select("email")
    .eq("wants_updates", true)
    .not("email", "is", null);
  if (error) {
    console.error("[heard] getOptInCount failed:", error.message);
    return null;
  }
  return new Set(
    (data ?? [])
      .map((r) => (r.email ?? "").trim().toLowerCase())
      .filter((e) => e.length > 0),
  ).size;
}

// ─── Send (explicit, never automatic) ────────────────────────────────────────

export interface SendEditionResult extends EditionActionResult {
  /** Number of recipients queued in the outbox batch (the dispatcher sends
   *  them within minutes; per-recipient outcomes land in email_sends). */
  sent: number;
}

/** Queue a PUBLISHED edition for everyone who asked to hear what we learn —
 *  distinct story_submissions.email where wants_updates = true and email is not
 *  null. One atomic email-outbox batch (delay 0 — publishing was already an
 *  explicit, confirmed act) drained by the dispatcher, so one bad address
 *  never blocks the rest and every outcome is recorded. This is deliberately
 *  a SEPARATE action from publish, triggered by hand. */
export async function sendEditionToOptIns(
  editionId: string,
): Promise<SendEditionResult> {
  const ctx = await requireAdmin();
  if (!editionId || typeof editionId !== "string") {
    return { ok: false, message: "Bad edition id.", sent: 0 };
  }

  // Dark-deploy guard: with the outbox switched off, the batch would queue
  // and never send — the founder would believe people were told when nobody
  // was. Refuse loudly instead.
  if (process.env.OUTBOX_ENABLED !== "true") {
    return {
      ok: false,
      message:
        "Email queueing is switched off (OUTBOX_ENABLED is not set). Nothing was queued.",
      sent: 0,
    };
  }

  const admin = supabaseAdmin();

  const { data: edition, error: readErr } = await admin
    .from("heard_editions")
    .select("id, number, title, status")
    .eq("id", editionId)
    .maybeSingle();
  if (readErr) {
    console.error("[heard] sendEditionToOptIns read failed:", readErr.message);
    return { ok: false, message: "Couldn't read the edition. Try again.", sent: 0 };
  }
  if (!edition) return { ok: false, message: "Edition not found.", sent: 0 };
  if (edition.status !== "published") {
    return {
      ok: false,
      message: "Publish the edition before sharing it. Only published editions can be sent.",
      sent: 0,
    };
  }

  // Audience: distinct opted-in addresses. We read every matching row and
  // de-duplicate in code so one person who shared two stories hears once.
  const { data: rows, error: audErr } = await admin
    .from("story_submissions")
    .select("email")
    .eq("wants_updates", true)
    .not("email", "is", null);
  if (audErr) {
    console.error("[heard] sendEditionToOptIns audience read failed:", audErr.message);
    return { ok: false, message: "Couldn't read the audience. Try again.", sent: 0 };
  }

  const recipients = Array.from(
    new Set(
      (rows ?? [])
        .map((r) => (r.email ?? "").trim().toLowerCase())
        .filter((e) => e.length > 0),
    ),
  );

  if (recipients.length === 0) {
    return {
      ok: true,
      message: "Nobody has asked to hear what we learn yet, so there was no one to email.",
      sent: 0,
    };
  }

  // ONE outbox batch instead of an inline send loop. The insert is atomic —
  // either every opted-in address is queued or none are — and the dispatcher
  // handles per-recipient retries and failure records, so one bad address
  // never strands the rest. delayMinutes 0: publishing was already an
  // explicit confirmed act, so there is no undo window to honour here.
  const url = `${getOrigin()}/heard`;
  let batchId: string;
  let queued: number;
  try {
    const res = await enqueueBatch({
      templateKey: "heard-edition",
      recipients: recipients.map((to) => ({
        to,
        vars: { number: edition.number, title: edition.title, url },
        entityType: "heard_edition",
        entityId: editionId,
      })),
      createdBy: ctx.userId,
      delayMinutes: 0,
    });
    batchId = res.batchId;
    queued = res.count;
  } catch (err) {
    // Atomic failure: nothing was queued, so say exactly that.
    console.error("[heard] sendEditionToOptIns enqueue failed:", err);
    return {
      ok: false,
      message: "Couldn't queue the emails — nothing was queued. Try again.",
      sent: 0,
    };
  }

  await logAudit({
    action: "heard_edition_send",
    entityType: "heard_edition",
    entityId: editionId,
    actorId: ctx.userId,
    actorEmail: ctx.email,
    metadata: {
      number: edition.number,
      recipients: recipients.length,
      batchId,
      queued,
    },
  });

  revalidatePath("/admin/heard");
  revalidatePath(`/admin/heard/${editionId}`);

  return {
    ok: true,
    message: `Queued for ${queued} ${queued === 1 ? "person" : "people"}.`,
    sent: queued,
  };
}
