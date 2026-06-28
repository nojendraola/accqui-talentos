// GET /api/admin/applications/[id]/ai-review/pdf — export ONE candidate's AI
// review (candidate_scores) as a PDF. Admin-only (authorizeAdmin); the service
// role reads the applicant + their score row, then the document is built in
// memory so a failed generation is always a JSON 500, never a partial PDF.
//
// INTERNAL/advisory document: the AI review is never a hiring decision and is
// never shared with the candidate (the PDF says so on the cover + footer).

import { supabaseAdmin } from "@/lib/supabase/admin";
import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { SCORE_DIMENSIONS } from "@/lib/admin/status";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { generateAiReviewPdf } from "@/lib/pdf/aiReviewPdf";

export const runtime = "nodejs";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

// ASCII-safe filename slug for the Content-Disposition header.
function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "applicant"
  );
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = await authorizeAdmin();
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ error: "Invalid applicant id." }, 400);

  const admin = supabaseAdmin();

  const { data: applicant, error: applicantError } = await admin
    .from("applicants")
    .select("id, full_name, email, role_interests, role_other, created_at")
    .eq("id", id)
    .maybeSingle();

  if (applicantError) {
    console.error("[admin/ai-review/pdf] applicant load failed:", applicantError);
    return json(
      { error: "We couldn't load this application just now. Please try again." },
      500,
    );
  }
  if (!applicant) return json({ error: "Applicant not found." }, 404);

  const { data: score, error: scoreError } = await admin
    .from("candidate_scores")
    .select(
      "mission_alignment, ownership, execution, creativity, curiosity, communication, reliability, total_score, recommended_role, summary, strengths, weaknesses, risks, suggested_questions, model, created_at",
    )
    .eq("applicant_id", id)
    .maybeSingle();

  if (scoreError) {
    console.error("[admin/ai-review/pdf] score load failed:", scoreError);
    return json(
      { error: "We couldn't load this AI review just now. Please try again." },
      500,
    );
  }
  if (!score) return json({ error: "No AI review to export yet." }, 404);

  const rolesApplied = (applicant.role_interests ?? [])
    .filter(Boolean)
    .map((r) => ROLE_LABELS[r] ?? r);
  if (applicant.role_other && applicant.role_other.trim()) {
    rolesApplied.push(applicant.role_other.trim());
  }

  const recommendedRoleLabel = score.recommended_role
    ? (ROLE_LABELS[score.recommended_role] ?? score.recommended_role)
    : null;

  // SCORE_DIMENSIONS is the single source of truth for sub-score labels + order.
  const scoreRow = score as Record<string, unknown>;
  const subScores = SCORE_DIMENSIONS.map((d) => ({
    label: d.label,
    value: (scoreRow[d.key as string] as number | null) ?? null,
  }));

  const exportedAt = new Date();

  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await generateAiReviewPdf({
      applicantId: applicant.id,
      fullName: applicant.full_name,
      email: applicant.email,
      rolesApplied,
      recommendedRoleLabel,
      totalScore: score.total_score ?? null,
      subScores,
      summary: score.summary ?? null,
      strengths: score.strengths ?? [],
      weaknesses: score.weaknesses ?? [],
      risks: score.risks ?? [],
      suggestedQuestions: score.suggested_questions ?? [],
      model: score.model ?? null,
      reviewedAt: score.created_at,
      exportedAt,
    });
  } catch (err) {
    console.error("[admin/ai-review/pdf] generation failed:", err);
    return json(
      { error: "We couldn't generate this PDF. Nothing has changed. Please try again." },
      500,
    );
  }

  // Best-effort audit AFTER a successful build — never blocks the download.
  await logAudit({
    action: "application.ai_review_exported",
    entityType: "applicant",
    entityId: applicant.id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
  });

  const filename = `ai-review-${slug(applicant.full_name || applicant.email)}-${exportedAt
    .toISOString()
    .slice(0, 10)}.pdf`;

  return new Response(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(pdfBytes.byteLength),
      // Internal AI assessment + applicant PII: never cache in any shared layer.
      "Cache-Control": "no-store",
    },
  });
}
