// Resume tokens — capability links for the "continue your application"
// follow-up email. A random token is emailed (plaintext) and stored HASHED in
// resume_tokens; the resume route validates it server-side and lets the
// applicant pick up their own draft without a password.
//
// Server-only: uses crypto + the service-role client (bypasses RLS). Imported
// only by server code (the follow-up action + the /join/apply/resume route).

import { randomBytes, createHash } from "crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";

const TOKEN_TTL_DAYS = 14;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function siteOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "https://accqui.com");
}

/**
 * Mint a resume token for a draft applicant and return the absolute resume URL
 * (containing the plaintext token) to put in the email. Only the hash is
 * stored. Returns null on failure (e.g. the table isn't there yet) so the
 * caller can fall back to a plain /portal link.
 */
export async function createResumeUrl(applicantId: string): Promise<string | null> {
  try {
    const token = randomBytes(32).toString("base64url"); // ~43 url-safe chars
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 86_400_000).toISOString();

    const { error } = await supabaseAdmin().from("resume_tokens").insert({
      applicant_id: applicantId,
      token_hash: tokenHash,
      expires_at: expiresAt,
    });
    if (error) {
      console.error("[resume-token] mint failed:", error.message);
      return null;
    }
    return `${siteOrigin()}/join/apply/resume?token=${token}`;
  } catch (err) {
    console.error("[resume-token] mint threw:", err);
    return null;
  }
}

/**
 * Validate a resume token. Returns the applicant id IFF the token exists, hasn't
 * expired, and the applicant still has an in-progress (draft) application.
 * Stamps used_at on first use (visibility only — tokens stay reusable within
 * their window so the link works on any device for the email's lifetime).
 */
export async function redeemResumeToken(token: string): Promise<string | null> {
  if (!token || token.length < 20) return null;
  try {
    const admin = supabaseAdmin();
    const tokenHash = hashToken(token);

    const { data, error } = await admin
      .from("resume_tokens")
      .select("applicant_id, expires_at, used_at")
      .eq("token_hash", tokenHash)
      .maybeSingle();
    if (error || !data) return null;
    if (new Date(data.expires_at).getTime() < Date.now()) return null; // expired

    // The draft must still be resumable — never resume a submitted/gone row.
    const { data: app } = await admin
      .from("applicants")
      .select("id, draft")
      .eq("id", data.applicant_id)
      .maybeSingle();
    if (!app || app.draft !== true) return null;

    if (!data.used_at) {
      await admin
        .from("resume_tokens")
        .update({ used_at: new Date().toISOString() })
        .eq("token_hash", tokenHash);
    }
    return data.applicant_id;
  } catch (err) {
    console.error("[resume-token] redeem threw:", err);
    return null;
  }
}
