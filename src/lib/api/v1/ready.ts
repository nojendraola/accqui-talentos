// The one way a protected renter-domain /v1 route requires a SET-UP account.
//
// ── WHY THE SECURITY BOUNDARY IS HERE, NOT IN THE iOS UI ────────────────────
// The iOS shell hides Home until `setup.setupReady`, but the UI is not a
// security boundary — a hand-crafted request with a valid bearer could reach any
// renter-data endpoint while the account still lacks a name or current consent.
// `withReadyActor` resolves the SERVER-computed readiness (the same
// `computeSetupState` the shell reads) and refuses with a typed
// `ACCOUNT_SETUP_REQUIRED` before the handler runs. Setup itself — `/v1/me`,
// consent recording, authentication recovery — deliberately does NOT use this,
// or a renter could never finish setting up.
import "server-only";

import { type ActorHandler, ApiError, withActor } from "@/lib/api/v1/route";
import { getOwnProfile } from "@/lib/account/profile";
import { getConsentStatusFor } from "@/lib/account/consent-store";
import { computeSetupState } from "@/lib/account/consent";

/**
 * Wrap a handler so it runs only for a verified caller whose account is SET UP
 * (has a name AND current Terms/Privacy consent). Same auth boundary as
 * `withActor`, plus the readiness gate.
 */
export function withReadyActor(handler: ActorHandler) {
  return withActor(async (userId, request, context) => {
    const [profile, consents] = await Promise.all([
      getOwnProfile(userId),
      getConsentStatusFor(userId),
    ]);
    // A query fault is ours — keep the session, report a fault (never 404/401,
    // which a native client reads as "signed out").
    if (!profile.ok || !consents.ok) {
      throw new ApiError("INTERNAL", 500, "We couldn't check your account. Try again.");
    }

    const setup = computeSetupState(profile.profile.fullName, consents.status);
    if (!setup.setupReady) {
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
