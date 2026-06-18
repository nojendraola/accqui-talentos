// GET /api/admin/applications/[id]/pdf — export ONE applicant's full
// application as a PDF. Admin-only (authorizeAdmin); the service role reads
// the applicant + their candidate_answers, then the document is built in
// memory so a failed generation is always a JSON 500, never a partial PDF.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { STATUS_LABELS, isApplicationStatus } from "@/lib/admin/status";
import { ROLE_LABELS } from "@/lib/constants/roles";
import {
  generateApplicationPdf,
  type ApplicationAnswer,
} from "@/lib/pdf/applicationPdf";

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
    .select(
      "id, full_name, email, status, phone, country, state, city, university, role_interests, role_other, linkedin_url, portfolio_url, github_url, twitter_url, availability, source, created_at, submitted_at",
    )
    .eq("id", id)
    .maybeSingle();

  if (applicantError) {
    console.error("[admin/applications/pdf] applicant load failed:", applicantError);
    return json(
      { error: "We couldn't load this application just now. Please try again." },
      500,
    );
  }
  if (!applicant) return json({ error: "Applicant not found." }, 404);

  const { data: answers, error: answersError } = await admin
    .from("candidate_answers")
    .select("step, question_key, answer")
    .eq("applicant_id", id)
    .order("step", { ascending: true })
    .order("question_key", { ascending: true });

  if (answersError) {
    console.error("[admin/applications/pdf] answers load failed:", answersError);
    return json(
      { error: "We couldn't load this application's answers just now. Please try again." },
      500,
    );
  }

  const statusLabel = isApplicationStatus(applicant.status)
    ? STATUS_LABELS[applicant.status]
    : String(applicant.status);

  const roles = (applicant.role_interests ?? [])
    .filter(Boolean)
    .map((r) => ROLE_LABELS[r] ?? r);

  const pdfAnswers: ApplicationAnswer[] = (answers ?? []).map((a) => ({
    step: a.step,
    questionKey: a.question_key,
    answer: a.answer,
  }));

  const exportedAt = new Date();

  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await generateApplicationPdf({
      applicantId: applicant.id,
      fullName: applicant.full_name,
      email: applicant.email,
      statusLabel,
      phone: applicant.phone,
      country: applicant.country,
      state: applicant.state,
      city: applicant.city,
      university: applicant.university,
      roles,
      roleOther: applicant.role_other,
      linkedinUrl: applicant.linkedin_url,
      portfolioUrl: applicant.portfolio_url,
      githubUrl: applicant.github_url,
      twitterUrl: applicant.twitter_url,
      availability: applicant.availability,
      source: applicant.source,
      createdAt: applicant.created_at,
      submittedAt: applicant.submitted_at,
      exportedAt,
      answers: pdfAnswers,
    });
  } catch (err) {
    console.error("[admin/applications/pdf] generation failed:", err);
    return json(
      { error: "We couldn't generate this PDF. Nothing has changed. Please try again." },
      500,
    );
  }

  // Best-effort audit AFTER a successful build — never blocks the download.
  await logAudit({
    action: "application.exported",
    entityType: "applicant",
    entityId: applicant.id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    metadata: { answer_count: pdfAnswers.length },
  });

  const filename = `application-${slug(applicant.full_name || applicant.email)}-${exportedAt
    .toISOString()
    .slice(0, 10)}.pdf`;

  return new Response(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(pdfBytes.byteLength),
      // Applicant PII: never cache in any shared layer.
      "Cache-Control": "no-store",
    },
  });
}
