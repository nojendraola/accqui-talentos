"use server";

// Server action for the anonymous /story flow.
//
// The browser NEVER writes to story_submissions directly. It calls
// submitStory(), which validates server-side and writes with the
// service-role client (bypassing RLS) — the same pattern as
// src/app/beta/actions.ts and src/app/join/apply/draft-actions.ts.
//
// Anonymity is structural: no account, no OTP, no name field exists in the
// payload. Email is optional and only stored when the visitor asks to hear
// what we learn.

import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendStoryThanks } from "@/lib/email/resend";
import { allowByIp } from "@/lib/rate-limit";
import type { Database } from "@/lib/supabase/types";

// Same permissive-but-sane email shape used across the public write actions.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const STORY_MAX = 8000;
const FOLLOWUP_MAX = 4000;

// Mirrors the option ids rendered by StoryFlow — anything else is dropped.
const EVER_RENTED_VALUES = new Set(["previously", "currently", "no"]);
const ISSUE_LABELS = new Set([
  "Deposit disputes",
  "Maintenance issues",
  "Scam listings",
  "Hidden fees",
  "Guarantor problems",
  "Utility setup problems",
  "Poor communication",
]);

export interface StoryPayload {
  ever_rented: string | null;
  city: string | null;
  story: string;
  /** Optional — the founding-belief question ("What did you only find out
   *  after you'd moved in?"). Capped at FOLLOWUP_MAX like the other
   *  follow-ups; column added in migration 0013. */
  discovered_after: string | null;
  issues: string[];
  challenged: string | null;
  wished_existed: string | null;
  consent_research: boolean;
  consent_publish: boolean;
  wants_updates: boolean;
  email: string | null;
  source: string | null;
  /** Honeypot — the visually-hidden "website" input. Humans leave it empty. */
  website: string;
}

export type SubmitStoryResult = { ok: true } | { ok: false; message: string };

type StoryInsert = Database["public"]["Tables"]["story_submissions"]["Insert"];

export async function submitStory(
  payload: StoryPayload,
): Promise<SubmitStoryResult> {
  const story = (payload.story ?? "").trim();
  if (story.length < 1) {
    return { ok: false, message: "The story itself is the one thing we need. A sentence is plenty." };
  }
  if (story.length > STORY_MAX) {
    return { ok: false, message: `That's longer than we can store. Please trim it to ${STORY_MAX.toLocaleString("en-GB")} characters.` };
  }

  const discoveredAfter = (payload.discovered_after ?? "").trim();
  const challenged = (payload.challenged ?? "").trim();
  const wished = (payload.wished_existed ?? "").trim();
  if (
    discoveredAfter.length > FOLLOWUP_MAX ||
    challenged.length > FOLLOWUP_MAX ||
    wished.length > FOLLOWUP_MAX
  ) {
    return { ok: false, message: `Each follow-up answer needs to fit in ${FOLLOWUP_MAX.toLocaleString("en-GB")} characters.` };
  }

  if (payload.consent_research !== true) {
    return { ok: false, message: "We can only keep your story with your permission. Please tick the consent box." };
  }

  const honeypotTripped = (payload.website ?? "").trim().length > 0;

  const email = (payload.email ?? "").trim().toLowerCase();
  if (email && (email.length > 254 || !EMAIL_RE.test(email))) {
    return { ok: false, message: "That email doesn't look right. Check it, or untick the email box." };
  }

  const everRented =
    payload.ever_rented && EVER_RENTED_VALUES.has(payload.ever_rented)
      ? payload.ever_rented
      : null;
  const city = (payload.city ?? "").trim().slice(0, 120) || null;
  const issues = Array.isArray(payload.issues)
    ? payload.issues.filter((i) => ISSUE_LABELS.has(i))
    : [];
  const source = (payload.source ?? "").trim().slice(0, 500) || null;

  const row: StoryInsert = {
    ever_rented: everRented,
    city,
    story,
    discovered_after: discoveredAfter || null,
    issues: issues.length ? issues : null,
    challenged: challenged || null,
    wished_existed: wished || null,
    consent_research: true,
    consent_publish: payload.consent_publish === true,
    email: email || null,
    wants_updates: payload.wants_updates === true && !!email,
    source,
    honeypot_tripped: honeypotTripped,
  };

  const supabase = supabaseAdmin();

  // Per-IP throttle BEFORE the write or the thank-you email. Unlike waitlist/OTP
  // (one email per address), the thank-you re-sends on every submission, so an
  // unthrottled action can flood one victim's inbox. Fails closed; generous
  // ceiling so a genuine storyteller is never blocked.
  const h = await headers();
  if (!(await allowByIp(supabase, h, { action: "story-submit", windowSeconds: 3600, max: 10 }))) {
    return { ok: false, message: "You've sent a few already — give it a little while and try again." };
  }

  try {
    const { error } = await supabase.from("story_submissions").insert(row);
    if (error) throw error;
  } catch (err) {
    console.error("submitStory error:", err);
    return { ok: false, message: "We couldn't save your story just then. Give it a moment and try again. Your words are still in this tab." };
  }

  // Bots get a quiet ok — the row is flagged, no email goes out.
  if (honeypotTripped) return { ok: true };

  if (email) {
    try {
      await sendStoryThanks(email);
    } catch (err) {
      // Best-effort: a failed thank-you email never fails the submission.
      console.error("sendStoryThanks failed:", err);
    }
  }

  return { ok: true };
}
