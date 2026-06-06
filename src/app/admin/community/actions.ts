"use server";

// Admin community server actions.
// requireAdmin() re-verifies the session on every call — layout gating alone
// is not sufficient since server actions are independently callable endpoints.
// All writes use supabaseAdmin() after that check.
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

type AdminContext = { userId: string; email: string };

// Throws unless the caller has an admin or super_admin role.
async function requireAdmin(): Promise<AdminContext> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, email")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    throw new Error("Not authorised");
  }

  return { userId: user.id, email: profile.email };
}

// ── postAnnouncement ────────────────────────────────────────────────────────
export async function postAnnouncement(
  title: string,
  body: string,
  pinned: boolean,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const admin = await requireAdmin();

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

  const db = supabaseAdmin();

  const { data, error } = await db
    .from("community_posts")
    .insert({
      title: trimmedTitle,
      body: trimmedBody,
      kind: "announcement",
      author_id: admin.userId,
      pinned,
    })
    .select("id")
    .single();

  if (error) {
    console.error("postAnnouncement error:", error);
    return { ok: false, error: "Something went wrong — please try again." };
  }

  // Audit log — best effort
  await db.from("audit_logs").insert({
    action: "community.announcement.create",
    entity_type: "community_post",
    entity_id: data.id,
    actor_id: admin.userId,
    actor_email: admin.email,
    after: { title: trimmedTitle, pinned },
  });

  revalidatePath("/community");
  revalidatePath("/admin/community");
  return { ok: true, id: data.id };
}

// ── createEvent ─────────────────────────────────────────────────────────────
export async function createEvent(fields: {
  title: string;
  description?: string;
  starts_at?: string;
  location?: string;
  url?: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const admin = await requireAdmin();

  const trimmedTitle = fields.title.trim();
  if (!trimmedTitle || trimmedTitle.length < 1) {
    return { ok: false, error: "A title is required." };
  }
  if (trimmedTitle.length > 200) {
    return { ok: false, error: "Title must be 200 characters or fewer." };
  }

  // Validate starts_at if provided
  if (fields.starts_at) {
    const d = new Date(fields.starts_at);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, error: "Please enter a valid date and time." };
    }
  }

  const db = supabaseAdmin();

  const { data, error } = await db
    .from("community_events")
    .insert({
      title: trimmedTitle,
      description: fields.description?.trim() || null,
      starts_at: fields.starts_at || null,
      location: fields.location?.trim() || null,
      url: fields.url?.trim() || null,
    })
    .select("id")
    .single();

  if (error) {
    console.error("createEvent error:", error);
    return { ok: false, error: "Something went wrong — please try again." };
  }

  // Audit log — best effort
  await db.from("audit_logs").insert({
    action: "community.event.create",
    entity_type: "community_event",
    entity_id: data.id,
    actor_id: admin.userId,
    actor_email: admin.email,
    after: { title: trimmedTitle, starts_at: fields.starts_at },
  });

  revalidatePath("/community");
  revalidatePath("/admin/community");
  return { ok: true, id: data.id };
}

// ── deletePost ──────────────────────────────────────────────────────────────
// Deletes a community post (announcement or discussion). Related comments
// should be cascaded at the DB level; if not, they'll become orphaned rows
// — the orchestrator should ensure the FK has ON DELETE CASCADE.
export async function deletePost(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();

  const db = supabaseAdmin();

  // Read before for the audit trail
  const { data: existing } = await db
    .from("community_posts")
    .select("title, kind")
    .eq("id", id)
    .maybeSingle();

  const { error } = await db
    .from("community_posts")
    .delete()
    .eq("id", id);

  if (error) {
    console.error("deletePost error:", error);
    return { ok: false, error: "Something went wrong — please try again." };
  }

  // Audit log — best effort
  await db.from("audit_logs").insert({
    action: "community.post.delete",
    entity_type: "community_post",
    entity_id: id,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: existing ?? null,
  });

  revalidatePath("/community");
  revalidatePath("/admin/community");
  return { ok: true };
}

// ── deleteEvent ─────────────────────────────────────────────────────────────
export async function deleteEvent(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();

  const db = supabaseAdmin();

  const { data: existing } = await db
    .from("community_events")
    .select("title")
    .eq("id", id)
    .maybeSingle();

  const { error } = await db
    .from("community_events")
    .delete()
    .eq("id", id);

  if (error) {
    console.error("deleteEvent error:", error);
    return { ok: false, error: "Something went wrong — please try again." };
  }

  await db.from("audit_logs").insert({
    action: "community.event.delete",
    entity_type: "community_event",
    entity_id: id,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: existing ?? null,
  });

  revalidatePath("/community");
  revalidatePath("/admin/community");
  return { ok: true };
}

// ── setPinned ───────────────────────────────────────────────────────────────
// Toggles the pinned state of an announcement.
export async function setPinned(
  id: string,
  pinned: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();

  const db = supabaseAdmin();

  const { error } = await db
    .from("community_posts")
    .update({ pinned })
    .eq("id", id);

  if (error) {
    console.error("setPinned error:", error);
    return { ok: false, error: "Something went wrong — please try again." };
  }

  await db.from("audit_logs").insert({
    action: pinned ? "community.post.pin" : "community.post.unpin",
    entity_type: "community_post",
    entity_id: id,
    actor_id: admin.userId,
    actor_email: admin.email,
    after: { pinned },
  });

  revalidatePath("/community");
  revalidatePath("/admin/community");
  return { ok: true };
}
