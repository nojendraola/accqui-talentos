"use server";

// Contributor admin actions. Every action re-verifies the caller is an
// admin / super_admin before performing any privileged write — the layout
// gate is not sufficient on its own because server actions are independently
// callable endpoints.
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

type AdminContext = {
  userId: string;
  email: string;
};

// Throws unless the current session belongs to an admin / super_admin.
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

/**
 * Toggle a contributor's active status.
 * Returns { ok: true } on success, throws on failure.
 */
export async function setContributorActive(
  id: string,
  active: boolean,
): Promise<{ ok: true }> {
  const admin = await requireAdmin();
  const db = supabaseAdmin();

  // Read the current value for the audit trail.
  const { data: current, error: readErr } = await db
    .from("contributors")
    .select("active, full_name, email")
    .eq("id", id)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Contributor not found");

  // Only write if the value is actually changing.
  const before = current.active;
  if (before === active) return { ok: true };

  const { error: updateErr } = await db
    .from("contributors")
    .update({ active })
    .eq("id", id);
  if (updateErr) throw new Error(updateErr.message);

  // Audit log — best-effort; never block the update on logging failures.
  await db.from("audit_logs").insert({
    action: "contributor.active.update",
    entity_type: "contributor",
    entity_id: id,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { active: before },
    after: { active },
    context: { full_name: current.full_name, email: current.email },
  });

  revalidatePath("/admin/contributors");

  return { ok: true };
}
