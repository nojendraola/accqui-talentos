"use server";

// Server action for persisting voice metadata + consent against a draft answer.
// Mirrors the security model of draft-actions.ts: the browser never writes to
// candidate_answers directly — it calls this action, which validates the draft
// and writes with the service-role client. Draft-gated: refuses submitted apps.
//
// The answer text is also written here (an UPSERT on (applicant_id, question_key)),
// so a voice answer is saved atomically with its metadata. The normal typing
// autosave path (draft-actions.saveAnswers) writes the same `answer` column;
// PostgREST upserts only touch the columns provided, so the two paths coexist.

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { publicRecruitmentReadRepository } from "@/lib/recruitment/application-repository";
import {
  RecruitmentStorageError,
  createRecruitmentUploadStorage,
  recruitmentObjectFromUploadedPath,
  validateRecruitmentUpload,
  type RecruitmentUploadInput,
} from "@/lib/recruitment/storage";

type CandidateAnswerInsert =
  Database["public"]["Tables"]["candidate_answers"]["Insert"];

export interface VoiceAnswerMeta {
  applicantId: string;
  questionKey: string;
  step: number;
  answer: string;
  inputMethod: "voice" | "mixed";
  originalTranscript?: string | null;
  editedAfterTranscription?: boolean;
  voiceProvider?: string | null;
  transcriptConfidence?: number | null;
  voiceConsentGiven?: boolean;
  audioStorageConsentGiven?: boolean;
}

export async function createRecruitmentUploadAuthorization(
  input: RecruitmentUploadInput,
): Promise<
  | { ok: true; provider: "SUPABASE"; path: string; token: string }
  | { ok: false; error: string }
> {
  try {
    const validated = validateRecruitmentUpload(input);
    const app = await publicRecruitmentReadRepository().getDraftGuard(validated.applicantId);
    if (!app) return { ok: false, error: "Draft not found." };
    if (!app.draft) {
      return { ok: false, error: "This application has already been submitted." };
    }
    const authorization = await createRecruitmentUploadStorage()
      .createUploadAuthorization(validated);
    return { ok: true, ...authorization };
  } catch {
    return { ok: false, error: "Couldn't prepare the upload. Please try again." };
  }
}

/**
 * Best-effort, read-only parity observation after Supabase accepted an upload.
 * It never copies bytes, changes the upload result or makes GCS a fallback.
 */
export async function observeRecruitmentUpload(
  input: RecruitmentUploadInput & { path: string },
): Promise<{ ok: boolean }> {
  try {
    const object = recruitmentObjectFromUploadedPath(input);
    const app = await publicRecruitmentReadRepository().getDraftGuard(object.applicantId);
    if (!app?.draft) return { ok: false };
    await createRecruitmentUploadStorage().observeUploadedObject(input);
    return { ok: true };
  } catch (error) {
    if (!(error instanceof RecruitmentStorageError)) {
      console.error("[recruitment-storage] upload observation failed");
    }
    return { ok: false };
  }
}

export async function saveVoiceAnswerMeta(
  meta: VoiceAnswerMeta,
): Promise<{ ok: boolean; error?: string }> {
  const { applicantId, questionKey } = meta;
  if (!applicantId || !questionKey) {
    return { ok: false, error: "Missing identifiers." };
  }
  if (meta.inputMethod !== "voice" && meta.inputMethod !== "mixed") {
    return { ok: false, error: "Invalid input method." };
  }

  const supabase = supabaseAdmin();
  try {
    // Draft gate: only ever touch an in-progress draft.
    const { data: app } = await supabase
      .from("applicants")
      .select("draft")
      .eq("id", applicantId)
      .maybeSingle();
    if (!app || !app.draft) return { ok: false, error: "Not a draft." };

    const now = new Date().toISOString();

    // Base row: answer + voice provenance. Cap absurd lengths defensively.
    // Consent columns are only set when consent was actually given, so a later
    // 'mixed' save can never null out a previously-recorded consent timestamp.
    const row: CandidateAnswerInsert = {
      applicant_id: applicantId,
      question_key: questionKey,
      answer: (meta.answer ?? "").slice(0, 20000),
      step: meta.step ?? 0,
      input_method: meta.inputMethod,
      original_transcript: meta.originalTranscript
        ? meta.originalTranscript.slice(0, 20000)
        : null,
      edited_after_transcription: meta.editedAfterTranscription ?? false,
      voice_provider: meta.voiceProvider ?? null,
      transcript_confidence:
        typeof meta.transcriptConfidence === "number"
          ? meta.transcriptConfidence
          : null,
      ...(meta.voiceConsentGiven
        ? { voice_consent_given: true, voice_consent_at: now }
        : {}),
      ...(meta.audioStorageConsentGiven
        ? { audio_storage_consent_given: true, audio_storage_consent_at: now }
        : {}),
    };

    const { error } = await supabase
      .from("candidate_answers")
      .upsert(row, { onConflict: "applicant_id,question_key" });
    if (error) throw error;

    return { ok: true };
  } catch {
    console.error("[voice-answer] save failed");
    return { ok: false, error: "Couldn't save voice details." };
  }
}
