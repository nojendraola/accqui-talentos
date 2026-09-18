// POST /api/voice/transcribe — secure server-side transcription path.
//
// The DEFAULT provider is the browser's Web Speech API, which transcribes
// in-browser and NEVER calls this route. This route exists for server-side
// providers (Wispr, etc.): it validates ownership + consent + the audio, then
// hands the bytes to the configured server provider. With the browser provider
// (or nothing configured) it returns 503 so the client falls back to on-device
// dictation. Secrets stay server-side.

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  isServerTranscriptionConfigured,
  transcribeOnServer,
} from "@/lib/voice/server";
import { logAudit } from "@/lib/audit";
import { createRecruitmentUploadStorage } from "@/lib/recruitment/storage";

export const runtime = "nodejs";

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

// Best-effort, per-instance rate limit. Serverless instances don't share memory,
// so this is a soft guard only — a shared store (e.g. Upstash) would be needed
// for a hard limit. TODO: move to a durable limiter if abuse appears.
const RATE = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 20;

function rateLimited(key: string): boolean {
  const now = Date.now();
  const hits = (RATE.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  RATE.set(key, hits);
  return hits.length > RATE_MAX;
}

const FieldsSchema = z.object({
  applicantId: z.string().uuid(),
  questionId: z.string().min(1).max(200),
  consentGiven: z.string(),
  allowAudioStorage: z.string().optional(),
});

function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export async function POST(request: Request): Promise<Response> {
  // The browser provider transcribes client-side; nothing to do here.
  if (!isServerTranscriptionConfigured()) {
    return json(
      {
        error:
          "Server transcription isn't configured. Voice is transcribed in your browser.",
      },
      503,
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Expected multipart form data." }, 400);
  }

  const parsed = FieldsSchema.safeParse({
    applicantId: form.get("applicantId"),
    questionId: form.get("questionId"),
    consentGiven: form.get("consentGiven"),
    allowAudioStorage: form.get("allowAudioStorage") ?? undefined,
  });
  if (!parsed.success) {
    return json({ error: "Missing or invalid fields." }, 400);
  }
  const { applicantId, questionId, consentGiven, allowAudioStorage } = parsed.data;

  if (consentGiven !== "true") {
    return json({ error: "Voice consent is required to transcribe." }, 403);
  }

  const audio = form.get("audio");
  if (!(audio instanceof Blob)) {
    return json({ error: "No audio was provided." }, 400);
  }
  if (audio.size === 0 || audio.size > MAX_BYTES) {
    return json({ error: "Audio is empty or too large (max 25MB)." }, 400);
  }
  if (audio.type && !audio.type.startsWith("audio/")) {
    return json({ error: "Unsupported audio type." }, 415);
  }

  if (rateLimited(applicantId)) {
    return json({ error: "Too many requests. Please wait a moment." }, 429);
  }

  const admin = supabaseAdmin();

  // Ownership: the unguessable applicant UUID is the capability (the public
  // application flow is anonymous), and it must still be an in-progress draft.
  const { data: app } = await admin
    .from("applicants")
    .select("draft")
    .eq("id", applicantId)
    .maybeSingle();
  if (!app) return json({ error: "Application not found." }, 404);
  if (!app.draft) return json({ error: "This application is no longer a draft." }, 409);

  await logAudit({
    action: "voice.transcription_requested",
    entityType: "applicant",
    entityId: applicantId,
    applicantId,
    metadata: { question_id: questionId, bytes: audio.size },
  });

  // Transcribe via the configured server provider.
  let transcript: string;
  let confidence: number | undefined;
  let provider: string;
  let audioBytes: Buffer;
  try {
    audioBytes = Buffer.from(await audio.arrayBuffer());
    const result = await transcribeOnServer(audioBytes, { mimeType: audio.type });
    transcript = result.transcript;
    confidence = result.confidence;
    provider = result.provider;
  } catch {
    console.error("[voice/transcribe] provider failed");
    await logAudit({
      action: "voice.transcription_failed",
      entityType: "applicant",
      entityId: applicantId,
      applicantId,
      metadata: { question_id: questionId },
    });
    return json(
      { error: "We couldn't transcribe that recording. Please try again or type your answer." },
      502,
    );
  }

  // Optional, consent-gated audio storage (off by default).
  let audioStored = false;
  let audioFileId: string | undefined;
  const storageEnabled = process.env.VOICE_AUDIO_STORAGE_ENABLED === "true";
  if (storageEnabled && allowAudioStorage === "true") {
    try {
      const stored = await createRecruitmentUploadStorage().writeOriginal(
        {
          applicantId,
          kind: "voice",
          contentType: audio.type || "audio/webm",
          sizeBytes: audio.size,
        },
        audioBytes,
      );
      const { data: row, error: insertError } = await admin
        .from("candidate_audio_submissions")
        .insert({
          applicant_id: applicantId,
          question_id: questionId,
          storage_path: stored.path,
          provider,
          transcript,
          consent_given: true,
          audio_storage_consent_given: true,
        })
        .select("id")
        .single();
      if (insertError || !row) throw new Error("audio metadata insert failed");
      audioStored = true;
      audioFileId = row.id;
    } catch {
      // Non-fatal: the transcript is still returned.
      console.error("[voice/transcribe] audio storage failed");
    }
  }

  await logAudit({
    action: "voice.transcription_completed",
    entityType: "applicant",
    entityId: applicantId,
    applicantId,
    metadata: { question_id: questionId, provider, audio_stored: audioStored },
  });

  return json({ transcript, confidence, provider, audioStored, audioFileId }, 200);
}
