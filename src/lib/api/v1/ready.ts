// The one way a protected renter-domain /v1 route requires a SET-UP account.
//
// ── WHY THE SECURITY BOUNDARY IS HERE, NOT IN THE iOS UI ────────────────────
// The iOS shell hides Home until `setup.setupReady`, but the UI is not a
// security boundary — a hand-crafted request with a valid bearer could reach any
// renter-data endpoint while the account still lacks a name or current consent.
// `withReadyActor` resolves the SERVER-computed readiness and refuses with a
// typed `ACCOUNT_SETUP_REQUIRED` before the handler runs. Setup itself —
// `/v1/me`, consent recording, authentication recovery — deliberately does NOT
// use this, or a renter could never finish setting up.
//
// ── ONE DATABASE OPERATION ON THE HOT PATH ─────────────────────────────────
// Every protected request passes through here, so readiness is a SINGLE call:
// `account_setup_state` (migration 0040) computes name + current required
// consents in one query, rather than a profile read plus a consents read.
import "server-only";

import { type ActorHandler, ApiError, withActor } from "@/lib/api/v1/route";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { CONSENT_DOCUMENT_VERSIONS } from "@/lib/account/consent";

/**
 * Wrap a handler so it runs only for a verified caller whose account is SET UP
 * (has a name AND current Terms/Privacy consent). Same auth boundary as
 * `withActor`, plus the readiness gate — one DB call.
 */
export function withReadyActor(handler: ActorHandler) {
  return withActor(async (userId, request, context) => {
    // Current versions come from the code constants (the source of truth) so the
    // SQL never duplicates them.
    const { data, error } = await supabaseAdmin().rpc("account_setup_state", {
      p_user_id: userId,
      p_terms_version: CONSENT_DOCUMENT_VERSIONS.TERMS_OF_USE,
      p_privacy_version: CONSENT_DOCUMENT_VERSIONS.PRIVACY_NOTICE,
    });
    // A query fault is ours — keep the session, report a fault (never 404/401,
    // which a native client reads as "signed out").
    if (error) {
      throw new ApiError("INTERNAL", 500, "We couldn't check your account. Try again.");
    }

    const setup = data as unknown as { setupReady?: boolean } | null;
    if (!setup?.setupReady) {
      // Authenticated, but not set up. Refused at the security layer. The typed
      // reason lets a client route the person back to setup without parsing prose.
      throw new ApiError(
        "FORBIDDEN",
        403,
        "Finish setting up your account to continue.",
        { reason: "ACCOUNT_SETUP_REQUIRED" },
      );
    }

    return handler(userId, request, context);
  });
}
