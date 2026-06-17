"use server";

// Server actions for the anonymous application draft flow.
//
// The browser NEVER writes to the database directly. Instead it calls these
// server actions, which validate input and write with the service-role
// client (bypassing RLS). This is more secure than opening broad anon RLS
// policies: drafts can only be created/updated while draft=true, scoped to
// the unguessable applicant UUID the client holds. The moment an application
// is submitted (draft=false), these actions refuse to touch it.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { MAX_ROLE_SELECTIONS } from "@/lib/constants/roles";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Shown when someone starts a NEW application with an email that already has a
// SUBMITTED one. Surfaced verbatim by the flow so the applicant is pointed at
// sign-in instead of silently duplicating their application. (Not exported —
// this is a "use server" module, so only async functions may be exported.)
const ALREADY_APPLIED_MSG =
  "You've already applied with this email. Check your inbox for your portal sign-in.";
const UPLOAD_KINDS = ["cv", "portfolio", "evidence", "audio", "video", "other"] as const;
const UPLOAD_BUCKETS = ["candidate-files", "video-submissions", "audio-submissions"] as const;
type UploadKind = (typeof UPLOAD_KINDS)[number];
type UploadBucket = (typeof UPLOAD_BUCKETS)[number];

export interface DraftBasics {
  full_name: string;
  email: string;
  phone?: string | null;
  country?: string | null;
  state?: string | null;
  city?: string | null;
  university?: string | null;
  role_interests?: string[];
  role_other?: string | null;
  linkedin_url?: string | null;
  portfolio_url?: string | null;
  github_url?: string | null;
  twitter_url?: string | null;
  availability?: string | null;
  source?: string | null;
  /** Set by OTP verification, read back on resume so the wizard knows
   * Step 1 has already been verified. */
  email_verified_at?: string | null;
}

export interface DraftAnswerInput {
  question_key: string;
  answer: string;
  step: number;
}

function clean(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t.length ? t : null;
}

/**
 * Create a new draft applicant, or update an existing one. Returns the row id.
 * Validates email + name + role-count server-side. Refuses to update a row
 * that's already been submitted.
 */
export async function saveDraft(
  applicantId: string | null,
  basics: DraftBasics,
): Promise<
  | { ok: true; id: string }
  | { ok: false; error: string; code?: "already_applied" }
> {
  const fullName = (basics.full_name ?? "").trim();
  const email = (basics.email ?? "").trim().toLowerCase();

  if (fullName.length < 1 || fullName.length > 200) {
    return { ok: false, error: "Please enter your name." };
  }
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, error: "Please enter a valid email." };
  }
  const roleInterests = (basics.role_interests ?? []).slice(0, MAX_ROLE_SELECTIONS);

  const payload = {
    full_name: fullName,
    email,
    phone: clean(basics.phone),
    country: clean(basics.country),
    state: clean(basics.state),
    city: clean(basics.city),
    university: clean(basics.university),
    role_interests: roleInterests,
    role_other: clean(basics.role_other),
    linkedin_url: clean(basics.linkedin_url),
    portfolio_url: clean(basics.portfolio_url),
    github_url: clean(basics.github_url),
    twitter_url: clean(basics.twitter_url),
    availability: clean(basics.availability),
  };

  const supabase = supabaseAdmin();

  try {
    if (!applicantId) {
      // Email-keyed dedup — the root-cause guard against duplicate applicant
      // rows. The client only holds an applicantId in localStorage, so a fresh
      // start (new device, cleared storage, incognito, or returning after
      // abandoning) would otherwise INSERT a brand-new row for an email that
      // already has one. `email` is already lowercased above and every row is
      // written lowercased, so an exact match is reliable.
      //   • a SUBMITTED row exists -> refuse (they have already applied)
      //   • a DRAFT row exists     -> resume the most recent one (reuse its id)
      // Resuming never grants submit rights: the OTP gate is per-session client
      // state, so a fresh session must re-verify the email before it can submit.
      const { data: existingRows, error: lookupErr } = await supabase
        .from("applicants")
        .select("id, draft, updated_at")
        .eq("email", email)
        .order("updated_at", { ascending: false, nullsFirst: false });
      if (lookupErr) throw lookupErr;

      if ((existingRows ?? []).some((r) => r.draft === false)) {
        return { ok: false, error: ALREADY_APPLIED_MSG, code: "already_applied" };
      }
      const existingDraft = (existingRows ?? []).find((r) => r.draft === true);
      if (existingDraft) {
        const { error: resumeErr } = await supabase
          .from("applicants")
          .update(payload)
          .eq("id", existingDraft.id)
          .eq("draft", true);
        if (resumeErr) throw resumeErr;
        return { ok: true, id: existingDraft.id };
      }

      const { data, error } = await supabase
        .from("applicants")
        .insert({ ...payload, draft: true, source: clean(basics.source) })
        .select("id")
        .single();
      if (error) throw error;
      return { ok: true, id: data.id };
    }

    // Update — but only if it's still a draft.
    const { data: existing, error: readErr } = await supabase
      .from("applicants")
      .select("id, draft, email")
      .eq("id", applicantId)
      .maybeSingle();
    if (readErr) throw readErr;
    if (!existing) return { ok: false, error: "Draft not found." };
    if (!existing.draft) return { ok: false, error: "This application has already been submitted." };

    // If the email is being changed, invalidate any prior OTP verification
    // — the user must re-verify the new address before they can continue.
    const emailChanged = existing.email?.toLowerCase() !== email;
    const patch = emailChanged
      ? { ...payload, email_verified_at: null }
      : payload;

    const { error } = await supabase
      .from("applicants")
      .update(patch)
      .eq("id", applicantId)
      .eq("draft", true);
    if (error) throw error;
    return { ok: true, id: applicantId };
  } catch (err) {
    console.error("saveDraft error:", err);
    return { ok: false, error: "Couldn't save right now. Please try again." };
  }
}

/**
 * Upsert one or more answers for a draft. No-op if the applicant isn't a draft.
 */
export async function saveAnswers(
  applicantId: string,
  answers: DraftAnswerInput[],
): Promise<{ ok: boolean; error?: string }> {
  if (!applicantId || answers.length === 0) return { ok: true };
  const supabase = supabaseAdmin();
  try {
    // Guard: only write to a draft.
    const { data: app } = await supabase
      .from("applicants")
      .select("draft")
      .eq("id", applicantId)
      .maybeSingle();
    if (!app || !app.draft) return { ok: false, error: "Not a draft." };

    const rows = answers.map((a) => ({
      applicant_id: applicantId,
      question_key: a.question_key,
      answer: a.answer,
      step: a.step,
    }));
    const { error } = await supabase
      .from("candidate_answers")
      .upsert(rows, { onConflict: "applicant_id,question_key" });
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    console.error("saveAnswers error:", err);
    return { ok: false, error: "Couldn't save answers." };
  }
}

/**
 * Capture the OPTIONAL post-submission "everyday frustration" reflection shown on
 * /join/apply/submitted. This runs AFTER submit, when the row is no longer a
 * draft — the INVERSE of saveAnswers' guard (it requires draft === false). The
 * question_key is hard-coded server-side (never trusted from the client), step 7
 * keeps it in its own admin group, and the write is an idempotent upsert so
 * re-answering on a reload overwrites rather than erroring on the unique index.
 */
export async function savePostSubmitFrustration(
  applicantId: string,
  answer: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!applicantId || !UUID_RE.test(applicantId)) {
    return { ok: false, error: "Bad applicant id." };
  }
  const trimmed = (answer ?? "").trim().slice(0, 5000);
  if (!trimmed) return { ok: true }; // nothing to save — quietly ok
  const supabase = supabaseAdmin();
  try {
    // Guard: only on a SUBMITTED (non-draft) applicant. Prevents this
    // single-key action from being used to scribble on in-progress drafts.
    const { data: app } = await supabase
      .from("applicants")
      .select("draft")
      .eq("id", applicantId)
      .maybeSingle();
    if (!app) return { ok: false, error: "Not found." };
    if (app.draft) return { ok: false, error: "Not submitted yet." };

    const { error } = await supabase.from("candidate_answers").upsert(
      {
        applicant_id: applicantId,
        question_key: "everyday_frustration",
        answer: trimmed,
        step: 7,
      },
      { onConflict: "applicant_id,question_key" },
    );
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    console.error("savePostSubmitFrustration error:", err);
    return { ok: false, error: "Couldn't save right now." };
  }
}

/**
 * Mint a one-time signed upload URL for a draft applicant's file.
 *
 * Why this exists: the storage buckets let ANON write any path, but an
 * AUTHENTICATED user may only write to a folder named after their auth.uid().
 * The flow names objects `<applicantId>/…`, so a signed-in applicant's direct
 * upload is rejected by storage RLS ("Upload didn't go through"). A signed
 * upload URL is pre-authorised by the service role, so the browser can upload
 * regardless of its auth state — anon or signed-in, one code path.
 *
 * The server computes the path (the client can't target another location) and
 * only mints URLs for an in-progress draft.
 */
export async function createUploadUrl(input: {
  applicantId: string;
  kind: UploadKind;
  bucket: string;
  ext: string;
}): Promise<
  { ok: true; path: string; token: string } | { ok: false; error: string }
> {
  const { applicantId, kind, bucket } = input;
  const ext = (input.ext || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) || "bin";

  if (!applicantId || !UUID_RE.test(applicantId)) {
    return { ok: false, error: "Bad applicant id." };
  }
  if (!UPLOAD_KINDS.includes(kind)) {
    return { ok: false, error: "Unsupported upload kind." };
  }
  if (!UPLOAD_BUCKETS.includes(bucket as UploadBucket)) {
    return { ok: false, error: "Unsupported bucket." };
  }

  const supabase = supabaseAdmin();
  try {
    // Guard: only mint URLs for an in-progress draft.
    const { data: app } = await supabase
      .from("applicants")
      .select("draft")
      .eq("id", applicantId)
      .maybeSingle();
    if (!app) return { ok: false, error: "Draft not found." };
    if (!app.draft) {
      return { ok: false, error: "This application has already been submitted." };
    }

    // Server-owned path so the client can't point the upload elsewhere.
    const path = `${applicantId}/${kind}-${Date.now()}.${ext}`;
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUploadUrl(path);
    if (error || !data) {
      return { ok: false, error: "Couldn't prepare the upload. Please try again." };
    }
    return { ok: true, path, token: data.token };
  } catch (err) {
    console.error("createUploadUrl error:", err);
    return { ok: false, error: "Couldn't prepare the upload. Please try again." };
  }
}

export interface RecordUploadInput {
  applicantId: string;
  kind: UploadKind;
  bucket: string;
  path: string;
  filename: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
}

/**
 * Persist a row in `uploads` after the browser has uploaded the bytes to
 * storage. The browser uploads directly (the anon storage policy permits it),
 * then calls this to record the file — via the service-role client, like every
 * other write in this flow.
 *
 * Why this MUST be server-side: once OTP stamps `user_id` on the draft, the
 * applicant is no longer anon-visible (the anon SELECT policy is
 * `draft = true AND user_id IS NULL`), so the anon `uploads` INSERT RLS check
 * can no longer find it and the insert is denied — the "Uploaded, but we
 * couldn't save the record" error. Writing here removes that dependency and
 * works for every session state (anon, OTP-stamped, signed-in).
 *
 * Security: the unguessable applicant UUID is the capability. We additionally
 * require the storage path to live under that applicant's own folder and the
 * applicant to still be an in-progress draft — equivalent to, or stronger than,
 * the anon RLS it replaces.
 */
export async function recordUpload(
  input: RecordUploadInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { applicantId, kind, bucket, path, filename } = input;

  if (!applicantId || !UUID_RE.test(applicantId)) {
    return { ok: false, error: "Bad applicant id." };
  }
  if (!UPLOAD_KINDS.includes(kind)) {
    return { ok: false, error: "Unsupported upload kind." };
  }
  if (!UPLOAD_BUCKETS.includes(bucket as UploadBucket)) {
    return { ok: false, error: "Unsupported bucket." };
  }
  // Defense in depth: the object path must live under this applicant's folder
  // (matches how UploadField/MediaCapture name their objects).
  if (!path || !path.startsWith(`${applicantId}/`)) {
    return { ok: false, error: "Bad upload path." };
  }
  if (!filename || filename.length > 500) {
    return { ok: false, error: "Bad filename." };
  }

  const supabase = supabaseAdmin();
  try {
    // Guard: only attach files to an in-progress draft.
    const { data: app } = await supabase
      .from("applicants")
      .select("draft")
      .eq("id", applicantId)
      .maybeSingle();
    if (!app) return { ok: false, error: "Draft not found." };
    if (!app.draft) {
      return { ok: false, error: "This application has already been submitted." };
    }

    const { error } = await supabase.from("uploads").insert({
      applicant_id: applicantId,
      kind,
      bucket,
      path,
      filename,
      mime_type: input.mimeType ?? null,
      size_bytes: input.sizeBytes ?? null,
    });
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    console.error("recordUpload error:", err);
    return { ok: false, error: "Couldn't save the file record. Please try again." };
  }
}

/**
 * Load just the answers map for a draft (used by the autosave hook).
 */
export async function getAnswers(
  applicantId: string,
): Promise<Record<string, string>> {
  if (!applicantId) return {};
  const supabase = supabaseAdmin();
  try {
    const { data: app } = await supabase
      .from("applicants")
      .select("draft")
      .eq("id", applicantId)
      .maybeSingle();
    if (!app || !app.draft) return {};
    const { data: rows } = await supabase
      .from("candidate_answers")
      .select("question_key,answer")
      .eq("applicant_id", applicantId);
    const answers: Record<string, string> = {};
    for (const r of rows ?? []) answers[r.question_key] = r.answer ?? "";
    return answers;
  } catch (err) {
    console.error("getAnswers error:", err);
    return {};
  }
}

/**
 * Load a draft (basics + answers map) for resume. Returns null if the id is
 * unknown or already submitted (anon can only resume in-progress drafts).
 */
/**
 * Find the most recent draft applicant for the currently signed-in user,
 * by user_id OR by email (case-insensitive). Returns the row id so the
 * wizard can hydrate from it on /join/apply when the user signs in.
 *
 * Linkage: OTP verification sets user_id on the applicants row. Older
 * drafts created before sign-up are linked by email match — useful when
 * the user signed up via OTP THEN signed in on a new device with the temp
 * password.
 *
 * Returns null when there's no signed-in user, no draft, or the only
 * applicant rows are already submitted.
 */
export async function findDraftForCurrentUser(): Promise<string | null> {
  // Read auth from the user's session via the server-side client.
  const { supabaseServer } = await import("@/lib/supabase/server");
  const supabaseRls = await supabaseServer();
  const { data: { user } } = await supabaseRls.auth.getUser();
  if (!user) return null;

  const supabase = supabaseAdmin();
  const email = user.email?.toLowerCase() ?? "";
  // Match by user_id OR by email — the linking on OTP success sets user_id,
  // but we also accept email-only matches as a fallback.
  const orFilters = email
    ? `user_id.eq.${user.id},email.eq.${email}`
    : `user_id.eq.${user.id}`;

  const { data } = await supabase
    .from("applicants")
    .select("id, draft, updated_at")
    .or(orFilters)
    .eq("draft", true)
    .order("updated_at", { ascending: false })
    .limit(1);

  return data?.[0]?.id ?? null;
}

export async function getDraft(applicantId: string): Promise<{
  basics: DraftBasics | null;
  answers: Record<string, string>;
} | null> {
  if (!applicantId) return null;
  const supabase = supabaseAdmin();
  try {
    const { data: app } = await supabase
      .from("applicants")
      .select(
        "full_name,email,phone,country,state,city,university,role_interests,role_other,linkedin_url,portfolio_url,github_url,twitter_url,availability,draft,email_verified_at",
      )
      .eq("id", applicantId)
      .maybeSingle();
    if (!app || !app.draft) return null;

    const { data: answerRows } = await supabase
      .from("candidate_answers")
      .select("question_key,answer")
      .eq("applicant_id", applicantId);

    const answers: Record<string, string> = {};
    for (const r of answerRows ?? []) {
      answers[r.question_key] = r.answer ?? "";
    }

    return {
      basics: {
        full_name: app.full_name,
        email: app.email,
        phone: app.phone,
        country: app.country,
        state: app.state,
        city: app.city,
        university: app.university,
        role_interests: app.role_interests ?? [],
        role_other: app.role_other,
        linkedin_url: app.linkedin_url,
        portfolio_url: app.portfolio_url,
        github_url: app.github_url,
        twitter_url: app.twitter_url,
        availability: app.availability,
        email_verified_at: app.email_verified_at,
      },
      answers,
    };
  } catch (err) {
    console.error("getDraft error:", err);
    return null;
  }
}
