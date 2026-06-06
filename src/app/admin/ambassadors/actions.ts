"use server";

// Ambassador server actions. Every action re-verifies the caller is an admin
// via the session client before doing anything privileged — the layout guard
// is not enough on its own, since server actions are independently callable
// endpoints. supabaseAdmin() is used for writes only after that check passes.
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
 * Toggle an ambassador's active status. Re-verifies admin, reads the current
 * value for the audit trail, applies the update, then writes an audit_logs row.
 */
export async function setAmbassadorActive(
  id: string,
  active: boolean,
): Promise<{ ok: true }> {
  const admin = await requireAdmin();

  if (!id || typeof id !== "string") {
    throw new Error("Invalid ambassador id");
  }

  const db = supabaseAdmin();

  // Read current state for the audit trail — best practice from the contract.
  const { data: current, error: readErr } = await db
    .from("ambassadors")
    .select("active, full_name, email")
    .eq("id", id)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Ambassador not found");

  const before = current.active;

  const { error: updateErr } = await db
    .from("ambassadors")
    .update({ active })
    .eq("id", id);
  if (updateErr) throw new Error(updateErr.message);

  // Audit log — best effort; do not block the update on logging.
  await db.from("audit_logs").insert({
    action: "ambassador.active.update",
    entity_type: "ambassador",
    entity_id: id,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { active: before },
    after: { active },
    context: { full_name: current.full_name, email: current.email },
  });

  revalidatePath("/admin/ambassadors");

  return { ok: true };
}
