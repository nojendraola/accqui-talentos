"use server";

// Public waitlist server action. The write happens with the service-role
// client on the server — the anon key needs no write path to the waitlist
// table. One action serves both the email-only signup (homepage era) and the
// giveaway entry on /waitlist: giveaway fields are optional, and when any is
// present the whole entry is validated by the shared rules in
// src/lib/waitlist/giveaway.ts (the same module the client form uses).
//
// Privacy: nothing here logs a name, address, email or handle. Database errors
// are logged by code and message only (PostgREST messages carry no row values;
// the values sit in `details`, which is deliberately not logged).
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { sendWaitlistWelcome } from "@/lib/email/resend";
import {
  isValidEmail,
  normalizeEmail,
  validateGiveawayEntry,
  type GiveawayEntry,
  type GiveawayFieldErrors,
} from "@/lib/waitlist/giveaway";

export type JoinWaitlistInput = {
  email: string;
  city?: string;
  source?: string;
  // Giveaway entry (all three required together when any is present).
  fullName?: string;
  postcode?: string;
  address?: string;
  instagramHandle?: string;
};

export type JoinWaitlistResult =
  | { ok: true }
  | { ok: false; reason: "validation"; fieldErrors: GiveawayFieldErrors }
  | { ok: false; reason: "server" };

const GIVEAWAY_SOURCE = "waitlist-giveaway";

export async function joinWaitlistAction(
  input: JoinWaitlistInput,
): Promise<JoinWaitlistResult> {
  try {
    const isGiveaway =
      input.fullName !== undefined ||
      input.postcode !== undefined ||
      input.address !== undefined ||
      input.instagramHandle !== undefined;

    let email: string;
    let giveaway: GiveawayEntry | null = null;

    if (isGiveaway) {
      const v = validateGiveawayEntry({
        fullName: input.fullName,
        email: input.email,
        postcode: input.postcode,
        address: input.address,
        instagramHandle: input.instagramHandle,
      });
      if (!v.ok) return { ok: false, reason: "validation", fieldErrors: v.fieldErrors };
      giveaway = v.entry;
      email = v.entry.email;
    } else {
      email = normalizeEmail(input.email);
      if (!isValidEmail(email)) {
        return {
          ok: false,
          reason: "validation",
          fieldErrors: { email: "Enter a valid email address." },
        };
      }
    }

    const city = String(input.city ?? "").trim().slice(0, 120) || null;
    const source =
      String(input.source ?? "").trim().slice(0, 120) ||
      (isGiveaway ? GIVEAWAY_SOURCE : "signup-cta-talentos");

    const h = await headers();
    const db = supabaseAdmin();
    const { error } = await db.from("waitlist").insert({
      email,
      city,
      source,
      user_agent: h.get("user-agent"),
      referrer: h.get("referer"),
      ...(giveaway
        ? {
            full_name: giveaway.fullName,
            postcode: giveaway.postcode,
            address: giveaway.address,
            instagram_handle: giveaway.instagramHandle,
            // Submitting a handle never verifies anything; a person checks the
            // follow before the draw.
            instagram_verification_status: "pending",
          }
        : {}),
    });

    // 23505 (unique violation) = already on the list. Still a success for the
    // visitor, and the welcome email is not re-sent. For a giveaway entry the
    // existing row is completed where it is blank — never overwritten, so
    // knowing someone's email cannot rewrite their entry.
    if (error && error.code !== "23505") {
      console.error("[waitlist] insert failed:", error.code, error.message);
      return { ok: false, reason: "server" };
    }
    if (error) {
      if (giveaway) {
        const completed = await backfillGiveawayFields(db, email, giveaway);
        // Someone already on the list who has just entered the giveaway gets
        // the entry steps once; a plain re-signup gets nothing.
        if (completed) await welcome(email, giveaway);
      }
      return { ok: true };
    }

    await welcome(email, giveaway);
    return { ok: true };
  } catch (err) {
    console.error(
      "[waitlist] joinWaitlistAction failed:",
      err instanceof Error ? err.name : "unknown",
    );
    return { ok: false, reason: "server" };
  }
}

// Best-effort: an email failure must never fail the join — the row is
// already committed by the time this runs.
async function welcome(email: string, giveaway: GiveawayEntry | null): Promise<void> {
  try {
    await sendWaitlistWelcome(email, {
      fullName: giveaway?.fullName ?? null,
      giveaway: giveaway !== null,
      instagramHandle: giveaway?.instagramHandle ?? null,
    });
  } catch {
    console.error("[waitlist] welcome email failed (non-fatal)");
  }
}

// The unique index is on lower(email), so match the same way. LIKE wildcards
// in the address itself are escaped so "a_b@x.com" cannot match "aab@x.com".
// Resolves true when the row went from "no handle" to "handle" (a completed
// giveaway entry), false otherwise.
async function backfillGiveawayFields(
  db: SupabaseClient<Database>,
  email: string,
  entry: GiveawayEntry,
): Promise<boolean> {
  const pattern = email.replace(/[\\%_]/g, (m) => `\\${m}`);
  const { data: row, error } = await db
    .from("waitlist")
    .select("id, full_name, postcode, address, instagram_handle")
    .ilike("email", pattern)
    .limit(1)
    .maybeSingle();
  if (error || !row) {
    if (error) console.error("[waitlist] backfill lookup failed:", error.code);
    return false;
  }
  const patch: Database["public"]["Tables"]["waitlist"]["Update"] = {};
  if (!row.full_name) patch.full_name = entry.fullName;
  if (!row.postcode) patch.postcode = entry.postcode;
  if (!row.address) patch.address = entry.address;
  const newEntry = !row.instagram_handle;
  if (newEntry) {
    patch.instagram_handle = entry.instagramHandle;
    patch.instagram_verification_status = "pending";
  }
  if (Object.keys(patch).length === 0) return false;
  const { error: updErr } = await db.from("waitlist").update(patch).eq("id", row.id);
  if (updErr) {
    console.error("[waitlist] backfill update failed:", updErr.code);
    return false;
  }
  return newEntry;
}
