import "server-only";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

const assignment = z.object({
  id: z.uuid(), partner_id: z.uuid(),
  role: z.enum(["owner", "manager", "staff", "readonly"]),
  status: z.enum(["invited", "active", "suspended", "revoked"]),
});
type Failure = { state: "unauthenticated" | "forbidden" | "unavailable" };

// Web assignments are NOT Rewards API operational or financial permissions.
export async function getOwnPartnerAccess(): Promise<Failure | {
  state: "ready"; assignments: z.infer<typeof assignment>[]; hasMore: boolean;
}> {
  try {
    const db = await supabaseServer();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user || user.is_anonymous) return { state: "unauthenticated" };
    const { data, error } = await db.from("rewards_partner_access")
      .select("id, partner_id, role, status").eq("user_id", user.id)
      .order("id").limit(101);
    const parsed = z.array(assignment).safeParse(data);
    if (error || !parsed.success) return { state: "unavailable" };
    return { state: "ready", assignments: parsed.data.slice(0, 100), hasMore: parsed.data.length > 100 };
  } catch { return { state: "unavailable" }; }
}

export async function getAdminPartnerAccessSummary(): Promise<Failure | {
  state: "ready"; counts: { status: string; count: number }[];
}> {
  try {
    const db = await supabaseServer();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user || user.is_anonymous) return { state: "unauthenticated" };
    const { data: profile, error } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (error) return { state: "unavailable" };
    if (!profile || !["admin", "super_admin"].includes(profile.role)) return { state: "forbidden" };
    const counts = await Promise.all(["invited", "active", "suspended", "revoked"].map(async (status) => {
      const result = await db.from("rewards_partner_access").select("id", { count: "exact", head: true }).eq("status", status);
      if (result.error || result.count === null || !Number.isSafeInteger(result.count) || result.count < 0) throw new Error("Count unavailable");
      return { status, count: result.count };
    }));
    return { state: "ready", counts };
  } catch { return { state: "unavailable" }; }
}
