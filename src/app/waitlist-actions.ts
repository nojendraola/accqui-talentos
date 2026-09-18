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
import { sendWaitlistWelcome } from "@/lib/email/resend";
import {
  platformWaitlistRepository,
  WaitlistRepositoryError,
} from "@/lib/platform/waitlist-repository";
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
    const repository = platformWaitlistRepository();
    const result = await repository.join({
      email,
      city,
      source,
      userAgent: h.get("user-agent"),
      referrer: h.get("referer"),
      giveaway,
    });

    // Supabase preserves the current behavior while it remains authoritative.
    // Cloud SQL returns a durable pending transition, including on a retry
    // after a process stopped between the database commit and email delivery.
    for (const transition of result.welcomes) {
      const sent = await welcome(email, transition);
      if (!sent) break;
      if (transition.id) {
        await repository.completeWelcomeTransition(transition.id);
      }
    }
    return { ok: true };
  } catch (err) {
    console.error(
      "[waitlist] joinWaitlistAction failed:",
      err instanceof WaitlistRepositoryError
        ? err.code
        : err instanceof Error
          ? err.name
          : "unknown",
    );
    return { ok: false, reason: "server" };
  }
}

// Best-effort: an email failure must never fail the join — the row is
// already committed by the time this runs.
async function welcome(
  email: string,
  transition: {
    id: string | null;
    fullName: string | null;
    giveaway: boolean;
    instagramHandle: string | null;
  },
): Promise<boolean> {
  try {
    return await sendWaitlistWelcome(
      email,
      {
        fullName: transition.fullName,
        giveaway: transition.giveaway,
        instagramHandle: transition.instagramHandle,
      },
      transition.id
        ? { idempotencyKey: `waitlist-welcome-${transition.id}` }
        : undefined,
    );
  } catch {
    console.error("[waitlist] welcome email failed (non-fatal)");
    return false;
  }
}
