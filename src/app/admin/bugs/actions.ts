"use server";

// Admin server actions for bug report triage.
// Every action re-verifies the caller is an admin (same requireAdmin pattern
// as /admin/actions.ts) before using supabaseAdmin for the write.
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

type BugStatus = Database["public"]["Enums"]["bug_status"];
type BugSeverity = Database["public"]["Enums"]["bug_severity"];

const VALID_STATUSES: BugStatus[] = [
  "new",
  "triaged",
  "in_progress",
  "fixed",
  "wont_fix",
];

const VALID_SEVERITIES: BugSeverity[] = ["low", "medium", "high", "critical"];

function isBugStatus(value: string): value is BugStatus {
  return (VALID_STATUSES as string[]).includes(value);
}

function isBugSeverity(value: string): value is BugSeverity {
  return (VALID_SEVERITIES as string[]).includes(value);
}

type AdminContext = { userId: string; email: string };

// Throws unless the current session belongs to an admin / super_admin.
// Mirrors the pattern in /admin/actions.ts.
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

export async function setBugStatus(
  reportId: string,
  status: string,
): Promise<{ ok: true; status: BugStatus }> {
  const admin = await requireAdmin();

  if (!isBugStatus(status)) {
    throw new Error(`Invalid bug status: ${status}`);
  }

  const db = supabaseAdmin();

  // Read current value for the audit trail.
  const { data: current, error: readErr } = await db
    .from("bug_reports")
    .select("status, severity, title, email")
    .eq("id", reportId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Bug report not found");

  const { error: updateErr } = await db
    .from("bug_reports")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", reportId);
  if (updateErr) throw new Error(updateErr.message);

  // Audit log — best effort.
  await db.from("audit_logs").insert({
    action: "bug_report.status.update",
    entity_type: "bug_report",
    entity_id: reportId,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { status: current.status },
    after: { status },
  });

  revalidatePath("/admin/bugs");

  return { ok: true, status };
}

export async function setBugSeverity(
  reportId: string,
  severity: string,
): Promise<{ ok: true; severity: BugSeverity }> {
  const admin = await requireAdmin();

  if (!isBugSeverity(severity)) {
    throw new Error(`Invalid bug severity: ${severity}`);
  }

  const db = supabaseAdmin();

  const { data: current, error: readErr } = await db
    .from("bug_reports")
    .select("severity, status, title, email")
    .eq("id", reportId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!current) throw new Error("Bug report not found");

  const { error: updateErr } = await db
    .from("bug_reports")
    .update({ severity, updated_at: new Date().toISOString() })
    .eq("id", reportId);
  if (updateErr) throw new Error(updateErr.message);

  // Audit log — best effort.
  await db.from("audit_logs").insert({
    action: "bug_report.severity.update",
    entity_type: "bug_report",
    entity_id: reportId,
    actor_id: admin.userId,
    actor_email: admin.email,
    before: { severity: current.severity },
    after: { severity },
  });

  revalidatePath("/admin/bugs");

  return { ok: true, severity };
}
