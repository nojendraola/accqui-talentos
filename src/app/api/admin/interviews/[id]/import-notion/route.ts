// POST /api/admin/interviews/:id/import-notion
// Pull an interview transcript from a Notion "AI Meeting Notes" page. Admin-gated
// + env-gated (NOTION_API_KEY). The Notion page (or its parent database) must be
// shared with the internal Notion integration, or Notion returns 404.

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { authorizeAdmin } from "@/lib/admin/guards";
import { logAudit } from "@/lib/audit";
import { importTranscript } from "@/lib/transcripts/transcriptImportService";
import { TranscriptImportError } from "@/lib/transcripts/types";

export const runtime = "nodejs";

const BodySchema = z.object({ notionUrl: z.string().min(1).max(2000) });

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: interviewId } = await params;

  const auth = await authorizeAdmin();
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return json({ error: "A Notion page link is required." }, 400);

  const admin = supabaseAdmin();
  const { data: interview } = await admin
    .from("interviews")
    .select("id")
    .eq("id", interviewId)
    .maybeSingle();
  if (!interview) return json({ error: "Interview not found." }, 404);

  let imported: Awaited<ReturnType<typeof importTranscript>>;
  try {
    imported = await importTranscript({
      source: "notion",
      notionUrlOrId: parsed.data.notionUrl,
    });
  } catch (err) {
    if (err instanceof TranscriptImportError) {
      const status: Record<string, number> = {
        not_configured: 503,
        not_found: 404,
        empty: 400,
        fetch_failed: 502,
      };
      return json({ error: err.message }, status[err.code] ?? 400);
    }
    console.error("[import-notion] failed:", err);
    return json({ error: "Couldn't import from Notion just now." }, 500);
  }

  const { error } = await admin
    .from("interviews")
    .update({
      transcript_text: imported.text,
      transcript_source: "notion",
      notion_source_url: parsed.data.notionUrl,
    })
    .eq("id", interviewId);
  if (error) {
    console.error("[import-notion] save failed:", error);
    return json({ error: "Imported the notes, but couldn't save them." }, 500);
  }

  await logAudit({
    action: "interview.transcript_saved",
    entityType: "interview",
    entityId: interviewId,
    actorId: auth.ctx.userId,
    actorEmail: auth.ctx.email,
    interviewId,
    metadata: { source: "notion", word_count: imported.wordCount },
  });

  return json({ ok: true, wordCount: imported.wordCount, text: imported.text }, 200);
}
