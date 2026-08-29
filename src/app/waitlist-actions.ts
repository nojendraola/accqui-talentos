"use server";

// Public waitlist server action. Replaces the browser-side insert so the
// waitlist write happens with the service-role client on the server — the
// anon key no longer needs any write path to the waitlist table.
import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendWaitlistWelcome } from "@/lib/email/resend";
import { allowByIp } from "@/lib/rate-limit";

// Pragmatic shape check, not full RFC 5322 — the table's unique index dedupes
// and Resend rejects undeliverable addresses downstream.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function joinWaitlistAction(input: {
  email: string;
  city?: string;
  source?: string;
}): Promise<{ ok: boolean }> {
  try {
    const email = String(input.email ?? "").trim().toLowerCase();
    if (email.length > 320 || !EMAIL_RE.test(email)) {
      return { ok: false };
    }

    const city = String(input.city ?? "").trim().slice(0, 120) || null;
    const source =
      String(input.source ?? "").trim().slice(0, 120) || "signup-cta-talentos";

    const h = await headers();
    const db = supabaseAdmin();

    // Per-IP throttle BEFORE any write or email — an unthrottled anonymous
    // action is an enumerable welcome-email fan-out and a row-flood vector.
    // Fails closed. Generous ceiling so real signups are never blocked.
    if (!(await allowByIp(db, h, { action: "waitlist-join", windowSeconds: 3600, max: 10 }))) {
      return { ok: false };
    }

    const { error } = await db.from("waitlist").insert({
      email,
      city,
      source,
      user_agent: h.get("user-agent"),
      referrer: h.get("referer"),
    });

    // 23505 (unique violation) = already on the list. That still counts as
    // success for the visitor, but we skip the welcome email so re-submitting
    // the form never re-sends it.
    if (error && error.code !== "23505") {
      console.error("[waitlist] insert failed:", error.message);
      return { ok: false };
    }

    if (!error) {
      // Best-effort: an email failure must never fail the join — the row is
      // already committed by this point.
      try {
        await sendWaitlistWelcome(email);
      } catch (emailErr) {
        console.error("[waitlist] welcome email failed (non-fatal):", emailErr);
      }
    }

    return { ok: true };
  } catch (err) {
    console.error("[waitlist] joinWaitlistAction failed:", err);
    return { ok: false };
  }
}
