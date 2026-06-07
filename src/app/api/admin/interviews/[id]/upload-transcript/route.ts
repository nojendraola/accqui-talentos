// POST /api/admin/interviews/[id]/upload-transcript
// Accept a multipart FormData upload (field "file"), import it via the transcript
// import service, then persist the extracted text.
// Admin-only.

import { authorizeAdmin } from "@/lib/admin/guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { importTranscript } from "@/lib/transcripts/transcriptImportService";
import { TranscriptImportError } from "@/lib/transcripts/types";

export const runtime = "nodejs";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  // --- 1. Auth gate ----------------------------------------------------------
  const auth = await authorizeAdmin();
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

  // --- 2. Parse multipart form data ----------------------------------------
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return Response.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "A file must be provided in the 'file' field." }, { status: 400 });
  }

  // --- 3. Verify interview exists -------------------------------------------
  const admin = supabaseAdmin();
  const { data: interview, error: fetchErr } = await admin
    .from("interviews")
    .select("id")
    .eq("id", id)
    .maybeSingle();

  if (fetchErr) {
    console.error("[upload-transcript] fetch interview failed:", fetchErr);
    return Response.json({ error: "Could not load the interview." }, { status: 500 });
  }
  if (!interview) {
    return Response.json({ error: "Interview not found." }, { status: 404 });
  }

  // --- 4. Import transcript via the shared service -------------------------
  let result: Awaited<ReturnType<typeof importTranscript>>;
  try {
    result = await importTranscript({
      source: "file",
      file: {
        buffer: await file.arrayBuffer(),
        filename: file.name,
        mimeType: file.type || undefined,
      },
    });
  } catch (err) {
    if (err instanceof TranscriptImportError) {
      if (err.code === "unsupported_format") {
        return Response.json({ error: err.message }, { status: 415 });
      }
      if (err.code === "empty") {
        return Response.json({ error: err.message }, { status: 400 });
      }
      console.error("[upload-transcript] import failed:", err);
      return Response.json({ error: "Could not extract text from the file." }, { status: 500 });
    }
    console.error("[upload-transcript] unexpected error:", err);
    return Response.json({ error: "An unexpected error occurred." }, { status: 500 });
  }

  // --- 5. Update interviews row ---------------------------------------------
  const { error: updateErr } = await admin
    .from("interviews")
    .update({
      transcript_text: result.text,
      transcript_source: "file_upload",
    })
    .eq("id", id);

  if (updateErr) {
    console.error("[upload-transcript] update failed:", updateErr);
    return Response.json({ error: "Could not save the transcript." }, { status: 500 });
  }

  // --- 6. Audit (best-effort) -----------------------------------------------
  await logAudit({
    action: "interview.transcript_saved",
    entityType: "interview",
    entityId: id,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    interviewId: id,
    metadata: {
      interviewId: id,
      length: result.text.length,
      wordCount: result.wordCount,
      source: "file_upload",
      filename: file.name,
    },
  });

  return Response.json({ ok: true, wordCount: result.wordCount });
}
