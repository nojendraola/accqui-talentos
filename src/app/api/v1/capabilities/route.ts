// GET /api/v1/capabilities — "what is switched on for me?"
//
// ── THE QUESTION AN APP CANNOT OTHERWISE ASK ───────────────────────────────
// Every feature here is dark by default behind a server-side flag, and the AI
// surface is behind TWO gates (flag AND cohort). Server-side is the only place
// those checks can live, which leaves a client with one way to discover them:
// attempt the action and read the refusal. That is exactly what the two-gate
// design is meant to prevent — a renter meeting a control that fails when
// pressed, or a UI hiding a control on a guess and stranding a genuine tester.
// This route makes the gates legible BEFORE anything is attempted.
//
// ── ONE NAMED FLAG PER FIELD; THE CLIENT COMPOSES ──────────────────────────
// Each boolean is one flag's own answer, never a pre-collapsed AND:
//
//   video is available when  captureEnabled && videoEnabled
//   AI    is available when  aiEnabled      && betaCohort
//
// Composing here would be friendlier for one call site and wrong for the
// contract: "off" would arrive with its reason destroyed, so the app could not
// tell "walkthroughs are switched off, keep taking photos" from "capture is
// down entirely", and the two need different words in front of a person
// standing in an empty flat. Every gate is reported, so nothing is hidden; the
// composition rule above is the contract.
//
// ── READ-ONLY, WITH ONE DISCLOSED EXCEPTION ────────────────────────────────
// No writes are issued here and no service-role client is constructed here.
// `isBetaCohortMember` may perform a one-time identity adoption (claiming an
// email-keyed enrolment row for a user_id) via the admin client it owns. That
// write is identity reconciliation triggered by ANY authenticated cohort check,
// not something this endpoint decided to do — but it is the reason this route
// must run on `nodejs`, and it is stated rather than left to be discovered.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md

import { ActorVerificationUnavailableError, resolveActor } from "@/lib/auth/actor";
import {
  MINIMUM_SUPPORTED_CLIENT_BUILD,
  V1_API_VERSION,
  fail,
  ok,
} from "@/lib/api/v1/response";
import { isCaptureEnabled } from "@/lib/property/capture-session";
import {
  isPropertyAiEnabled,
  isPropertyAiImageEnabled,
  isPropertyAiVideoEnabled,
} from "@/lib/property/ai";
import { isVideoEnabled } from "@/lib/property/video";
import { isDocumentsEnabled } from "@/lib/property/documents";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";

// The cohort lookup needs the service-role client and the Supabase admin SDK.
export const runtime = "nodejs";

// The answer is per-actor and flags are read at request time. Never prerendered.
export const dynamic = "force-dynamic";

/**
 * The body's shape is the promise. Named so a change to it is a deliberate edit
 * to a versioned contract rather than an incidental object-literal tweak.
 */
type CapabilitiesPayload = {
  apiVersion: string;
  minimumClientBuild: number;
  capabilities: {
    captureEnabled: boolean;
    videoEnabled: boolean;
    aiEnabled: boolean;
    documentsEnabled: boolean;
    betaCohort: boolean;
  };
};

export async function GET(request: Request): Promise<Response> {
  try {
    // `request.headers`, not the request: the resolver is typed on "something
    // that can answer what the Authorization header is", so nothing about the
    // framework reaches it and a test can hand it a bare `Headers`.
    const actor = await resolveActor(request.headers);
    if (!actor.ok) {
      // ── FOUR REASONS, TWO CODES, BECAUSE ONLY ONE SPLIT IS ACTIONABLE ─────
      // MISSING, MALFORMED and INVALID differ only in how far a bad credential
      // got, which is useful in a log and harmful in a response — the client's
      // move is identical in all three. EXPIRED is the exception worth
      // publishing: it means refresh and retry, not sign the person out, and a
      // client that cannot tell the two apart treats every blip as a sign-out.
      // It leaks nothing — that label is read off the token's own unverified
      // `exp`, so a forger picks their own, and both labels are a refusal.
      return actor.reason === "EXPIRED"
        ? fail("TOKEN_EXPIRED", 401, "Your session has expired.")
        : fail("UNAUTHENTICATED", 401, "Sign in to continue.");
    }

    // Flags are read through their own helpers, never re-compared here. Each
    // one is fail-closed on the literal string "true", and a fourth hand-rolled
    // copy of that comparison is how a typo'd value ends up switching something
    // ON in one place while it stays off everywhere else.
    const payload: CapabilitiesPayload = {
      apiVersion: V1_API_VERSION,
      minimumClientBuild: MINIMUM_SUPPORTED_CLIENT_BUILD,
      capabilities: {
        captureEnabled: isCaptureEnabled(),
        videoEnabled: isVideoEnabled(),
        // ── WHY THIS IS NOT THE MASTER FLAG ALONE ────────────────────────
        // A run needs the master flag AND at least one media sub-flag: with
        // both sub-flags off, `buildRoomAnalysisContext` yields no media and
        // the run is refused NO_ELIGIBLE_MEDIA. Reporting the master alone
        // fails OPEN — the client shows the control, the renter presses it,
        // and gets a refusal for a configuration problem. That is precisely
        // the failure this endpoint exists to prevent, so the composition
        // here must match what enforcement actually requires.
        aiEnabled:
          isPropertyAiEnabled() &&
          (isPropertyAiImageEnabled() || isPropertyAiVideoEnabled()),
        // A single flag, not a composed AND — the whole Documents feature is dark
        // until the runbook's production blockers clear (Cloud Run identity,
        // scanner, purge). Fail-closed on the literal "true".
        documentsEnabled: isDocumentsEnabled(),
        betaCohort: await resolveCohort(actor.userId),
      },
    };

    // Nothing identifying goes back: no user id, no flag names, no provider,
    // no counts. A capability answer describes the caller's surface, and any
    // of those would describe our deployment instead.
    return ok(payload);
  } catch (error) {
    // ── "WE COULDN'T CHECK THE TOKEN" IS NOT "THE TOKEN IS BAD" ────────────
    // Auth being unreachable arrives as a throw precisely so it cannot be
    // mistaken for a verdict. Answering 401 here would make a Supabase outage
    // look like a rejected credential and sign every native client out; 500
    // would read as a defect in a request that is fine as sent. 503 says retry
    // with the same token.
    if (error instanceof ActorVerificationUnavailableError) {
      return fail("UNAVAILABLE", 503, "We couldn't check your sign-in. Try again shortly.");
    }
    // Whatever else broke, the client learns only that it broke. A thrown
    // Supabase or config error carries connection strings and table names in
    // its message.
    return fail("INTERNAL", 500, "We couldn't load your settings. Try again.");
  }
}

/**
 * Cohort membership, fail-closed on any fault.
 *
 * `isBetaCohortMember` already returns false for a missing row or a query
 * error; this catches the case where the admin client cannot even be built.
 * Answering false there is not a convenience — it is the ONLY answer that
 * matches enforcement. The action behind this gate performs the same lookup and
 * would also refuse, and a capabilities endpoint that claimed a capability the
 * server would then deny is worse than one that under-promises.
 */
async function resolveCohort(userId: string): Promise<boolean> {
  try {
    return await isBetaCohortMember(userId);
  } catch {
    return false;
  }
}
