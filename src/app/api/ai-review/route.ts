// POST /api/ai-review — run the AI Review Engine for one applicant.
// Volume 5, System 1. Admin-only. The admin RunAiReviewButton POSTs here.
//
// Thin wrapper: the pipeline itself lives in src/lib/ai/run-review.ts (shared
// with the post-submit auto trigger). This route keeps ONLY the gates:
//   1. Validate body { applicantId }.
//   2. Authenticate the caller and verify admin/super_admin role.
//   3. If no model provider is configured -> 503 (AI not configured yet).
//   4. Delegate to runAiReview(id, 'manual') and map its result back to the
//      pre-refactor response shape (RunAiReviewButton depends on it).

import { missingConfig } from "@/lib/ai/provider";
import { supabaseServer } from "@/lib/supabase/server";
import {
  runAiReview,
  httpStatusForAiReviewError,
} from "@/lib/ai/run-review";

// This route talks to Anthropic + the service-role client; keep it on Node.
export const runtime = "nodejs";

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function POST(request: Request): Promise<Response> {
  // --- 1. Parse + validate body -------------------------------------------
  let applicantId: unknown;
  try {
    const body = (await request.json()) as { applicantId?: unknown };
    applicantId = body?.applicantId;
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }
  if (typeof applicantId !== "string" || applicantId.trim() === "") {
    return json({ error: "applicantId is required." }, 400);
  }

  // --- 2. Authenticate + verify admin role --------------------------------
  const s = await supabaseServer();
  const {
    data: { user },
  } = await s.auth.getUser();
  if (!user) {
    return json({ error: "Not authenticated." }, 401);
  }

  const { data: profile, error: profileError } = await s
    .from("profiles")
    .select("role, email")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    return json({ error: "Could not resolve your profile." }, 403);
  }
  if (profile.role !== "admin" && profile.role !== "super_admin") {
    return json({ error: "Admin access required." }, 403);
  }

  // --- 3. Graceful degradation when no model provider is configured -------
  // The reason comes from the seam so it names the variable that is actually
  // missing for the provider actually selected — telling an operator running
  // on Vertex to "add ANTHROPIC_API_KEY" would send them to a dead end.
  const notConfigured = missingConfig();
  if (notConfigured) {
    return json({ error: `AI review is unavailable. ${notConfigured}` }, 503);
  }

  // --- 4. Delegate to the shared pipeline ----------------------------------
  const result = await runAiReview(applicantId, "manual", {
    id: user.id,
    email: profile.email,
  });

  if (!result.ok) {
    return json(
      { error: result.error ?? "The AI review could not be completed." },
      httpStatusForAiReviewError(result.error),
    );
  }

  return json({ ok: true, scoreId: result.scoreId }, 200);
}
