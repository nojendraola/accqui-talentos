"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/admin/guards";
import { COMMANDS_REQUIRING_REASON, runAdminCommand, WEB_ADMIN_COMMANDS } from "@/lib/rewards/web-admin-ops";
import { supabaseServer } from "@/lib/supabase/server";

export type AdminCommandState = { status: "idle" | "done" | "pending" | "failed"; message: string; idempotencyKey: string };

const input = z.object({
  type: z.enum(WEB_ADMIN_COMMANDS),
  resourceId: z.uuid(),
  reason: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
});

export async function adminCommandAction(previous: AdminCommandState, formData: FormData): Promise<AdminCommandState> {
  const parsed = input.safeParse({
    type: formData.get("type"),
    resourceId: formData.get("resourceId"),
    reason: formData.get("reason") ?? undefined,
    idempotencyKey: formData.get("idempotencyKey"),
  });
  const fresh = () => crypto.randomUUID();
  if (!parsed.success || parsed.data.idempotencyKey !== previous.idempotencyKey) {
    return { status: "failed", message: "Refresh the page and try again.", idempotencyKey: previous.idempotencyKey };
  }
  if (COMMANDS_REQUIRING_REASON.has(parsed.data.type) && (parsed.data.reason ?? "").length < 3) {
    return { status: "failed", message: "Add a short reason. It is kept in the audit trail.", idempotencyKey: previous.idempotencyKey };
  }
  let token: string;
  try {
    const actor = await requireSuperAdmin();
    const { data } = await (await supabaseServer()).auth.getSession();
    if (!data.session?.access_token || data.session.user.id !== actor.userId) throw new Error("session");
    token = data.session.access_token;
  } catch {
    return { status: "failed", message: "A current super-admin session is required.", idempotencyKey: previous.idempotencyKey };
  }
  const result = await runAdminCommand(token, { type: parsed.data.type, resourceId: parsed.data.resourceId, reason: parsed.data.reason || undefined }, parsed.data.idempotencyKey);
  if (result.state !== "ok") {
    const message = result.state === "forbidden"
      ? "Your account needs both super-admin access and an active Rewards operations membership."
      : result.state === "disabled" ? "Web administration is switched off for this environment." : "The Rewards service did not respond. Nothing was changed—try again.";
    return { status: "failed", message, idempotencyKey: result.state === "unavailable" ? previous.idempotencyKey : fresh() };
  }
  revalidatePath("/admin/rewards", "layout");
  if (result.data.status === "denied") return { status: "failed", message: result.data.message, idempotencyKey: fresh() };
  if (result.data.status === "pending_server_authorisation") return { status: "pending", message: "Recorded for second approval. Nothing has changed yet.", idempotencyKey: fresh() };
  return { status: "done", message: "Done. The change is recorded in the audit trail.", idempotencyKey: fresh() };
}
