"use server";

// Server action for filing a bug report from the public beta page.
// The reporter is optionally authenticated — we read the session via the
// cookie-backed server client and attach reporter_id + email when present.
// The insert itself goes through supabaseAdmin (service role) so anon users
// can file reports without requiring an explicit anon INSERT RLS policy.
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";

type BugSeverity = Database["public"]["Enums"]["bug_severity"];

const VALID_SEVERITIES: BugSeverity[] = ["low", "medium", "high", "critical"];

function isBugSeverity(value: string): value is BugSeverity {
  return (VALID_SEVERITIES as string[]).includes(value);
}

type SubmitInput = {
  title: string;
  description: string;
  severity: string;
  email: string;
  url: string;
};

type SubmitResult =
  | { ok: true }
  | { ok: false; error: string };

export async function submitBugReport(
  input: SubmitInput,
): Promise<SubmitResult> {
  // ── Validate ────────────────────────────────────────────────────────────
  const title = input.title.trim();
  if (title.length < 3) {
    return { ok: false, error: "Please give the bug a title of at least 3 characters." };
  }
  if (title.length > 200) {
    return { ok: false, error: "Title is a touch long — please keep it under 200 characters." };
  }

  if (!isBugSeverity(input.severity)) {
    return { ok: false, error: "Please choose a severity level." };
  }

  const description = input.description.trim() || null;
  const reporterUrl = input.url.trim() || null;

  // ── Read optional session ───────────────────────────────────────────────
  // We try to attach the authenticated user's id and email. If they aren't
  // signed in (or the session is expired), reporter_id stays null and we fall
  // back to whatever email they typed into the form.
  let reporterId: string | null = null;
  let resolvedEmail: string | null = null;

  try {
    const supabase = await supabaseServer();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      reporterId = user.id;
      resolvedEmail = user.email ?? null;
    }
  } catch {
    // Session read failure is non-fatal — we carry on as anon.
  }

  // If no authenticated email, use the form-provided email (may also be null).
  if (!resolvedEmail) {
    const formEmail = input.email.trim();
    resolvedEmail = formEmail || null;
  }

  // ── Insert via service role ─────────────────────────────────────────────
  const db = supabaseAdmin();

  const { error } = await db.from("bug_reports").insert({
    title,
    description,
    severity: input.severity as BugSeverity,
    reporter_id: reporterId,
    email: resolvedEmail,
    url: reporterUrl,
    // status defaults to 'new' in the schema
  });

  if (error) {
    console.error("bug_reports insert error:", error);
    return {
      ok: false,
      error: "Something went wrong saving your report. Please try again.",
    };
  }

  return { ok: true };
}
