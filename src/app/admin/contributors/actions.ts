"use server";

// Contributor admin actions. Every action re-verifies the caller is an
// admin / super_admin before performing any privileged write — the layout
// gate is not sufficient on its own because server actions are independently
// callable endpoints.
import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/admin/guards";

// requireAdmin is imported from @/lib/admin/guards (single source of truth).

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
