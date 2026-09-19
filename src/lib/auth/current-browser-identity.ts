import "server-only";

import { cookies } from "next/headers";

import {
  browserIdentityMode,
  type BrowserIdentityMode,
} from "@/lib/auth/browser-identity-mode";
import {
  IdentityPlatformSessionConfigurationError,
  identityPlatformSessionConfig,
} from "@/lib/auth/identity-platform-config";
import {
  IdentityPlatformSessionRejectedError,
  verifyIdentityPlatformSession,
} from "@/lib/auth/identity-platform-session";
import { supabaseServer } from "@/lib/supabase/server";

const DUAL_LEGACY_GRACE_MAX_MS = 30 * 24 * 60 * 60 * 1000;

type ProviderIdentity =
  | { status: "authenticated"; userId: string; verifiedEmail?: string }
  | { status: "absent" }
  | { status: "rejected" }
  | { status: "unavailable" };

export type CurrentBrowserIdentity = {
  userId: string;
  /** Email asserted and verified by the selected authentication provider. */
  verifiedEmail?: string;
  mode: BrowserIdentityMode;
  assurance:
    | "supabase"
    | "identity-platform"
    | "dual"
    | "dual-legacy-grace";
};

export type CurrentBrowserIdentityResult =
  | { ok: true; identity: CurrentBrowserIdentity }
  | {
      ok: false;
      reason:
        | "signed-out"
        | "verification-rejected"
        | "identity-mismatch"
        | "verification-unavailable";
    };

export interface CurrentBrowserIdentityDependencies {
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  readSupabase?: () => Promise<ProviderIdentity>;
  readIdentityPlatform?: () => Promise<ProviderIdentity>;
}

function parsedTime(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/**
 * The dual-mode exception for sessions created before Identity Platform opened.
 *
 * All three environment variables are required:
 *
 * - ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_ENABLED=true
 * - ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_STARTED_AT=<ISO timestamp>
 * - ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_UNTIL=<ISO timestamp>
 *
 * The interval must be positive and no longer than 30 days. It accepts only a
 * verified Supabase session when the Identity Platform cookie is absent. It
 * never overrides a rejected cookie, an authority outage, or an ID mismatch.
 */
export function dualLegacyGraceActive(
  env: NodeJS.ProcessEnv,
  now = Date.now(),
): boolean {
  if (env.ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_ENABLED !== "true") {
    return false;
  }

  const startedAt = parsedTime(
    env.ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_STARTED_AT,
  );
  const endsAt = parsedTime(
    env.ACCQUI_BROWSER_IDENTITY_DUAL_LEGACY_GRACE_UNTIL,
  );
  if (startedAt === null || endsAt === null) return false;

  const duration = endsAt - startedAt;
  return (
    duration > 0 &&
    duration <= DUAL_LEGACY_GRACE_MAX_MS &&
    now >= startedAt &&
    now < endsAt
  );
}

async function readCurrentSupabaseIdentity(): Promise<ProviderIdentity> {
  try {
    const {
      data: { user },
      error,
    } = await (await supabaseServer()).auth.getUser();
    if (user?.id) {
      const email = user.email?.trim().toLowerCase();
      return {
        status: "authenticated",
        userId: user.id,
        ...(user.email_confirmed_at && email ? { verifiedEmail: email } : {}),
      };
    }
    if (!error) return { status: "absent" };

    const status = typeof error.status === "number" ? error.status : 0;
    const retryable =
      status >= 500 ||
      error.name === "AuthRetryableFetchError" ||
      error.name === "AuthUnknownError";
    return { status: retryable ? "unavailable" : "rejected" };
  } catch {
    return { status: "unavailable" };
  }
}

async function readCurrentIdentityPlatformIdentity(
  env: NodeJS.ProcessEnv,
): Promise<ProviderIdentity> {
  try {
    const config = identityPlatformSessionConfig(env);
    if (!config) return { status: "unavailable" };

    const sessionCookie = (await cookies()).get(config.sessionCookieName)?.value;
    if (!sessionCookie) return { status: "absent" };

    const identity = await verifyIdentityPlatformSession(sessionCookie, config);
    return identity.uid
      ? {
          status: "authenticated",
          userId: identity.uid,
          ...(identity.verifiedEmail
            ? { verifiedEmail: identity.verifiedEmail }
            : {}),
        }
      : { status: "rejected" };
  } catch (error) {
    if (error instanceof IdentityPlatformSessionRejectedError) {
      return { status: "rejected" };
    }
    if (error instanceof IdentityPlatformSessionConfigurationError) {
      return { status: "unavailable" };
    }
    return { status: "unavailable" };
  }
}

function failedProvider(identity: ProviderIdentity): CurrentBrowserIdentityResult {
  return {
    ok: false,
    reason:
      identity.status === "unavailable"
        ? "verification-unavailable"
        : identity.status === "rejected"
          ? "verification-rejected"
          : "signed-out",
  };
}

/**
 * Resolve the verified browser identity selected by ACCQUI_BROWSER_IDENTITY_MODE.
 * Unknown or absent modes remain Supabase. Every migration mode fails closed.
 */
export async function currentBrowserIdentity(
  deps: CurrentBrowserIdentityDependencies = {},
): Promise<CurrentBrowserIdentityResult> {
  const env = deps.env ?? process.env;
  const mode = browserIdentityMode(env);
  const readSupabase = deps.readSupabase ?? readCurrentSupabaseIdentity;
  const readIdentityPlatform =
    deps.readIdentityPlatform ?? (() => readCurrentIdentityPlatformIdentity(env));

  if (mode === "supabase") {
    const identity = await readSupabase();
    return identity.status === "authenticated"
      ? {
          ok: true,
          identity: {
            userId: identity.userId,
            ...(identity.verifiedEmail
              ? { verifiedEmail: identity.verifiedEmail }
              : {}),
            mode,
            assurance: "supabase",
          },
        }
      : failedProvider(identity);
  }

  if (mode === "identity-platform") {
    const identity = await readIdentityPlatform();
    return identity.status === "authenticated"
      ? {
          ok: true,
          identity: {
            userId: identity.userId,
            ...(identity.verifiedEmail
              ? { verifiedEmail: identity.verifiedEmail }
              : {}),
            mode,
            assurance: "identity-platform",
          },
        }
      : failedProvider(identity);
  }

  const [supabaseIdentity, identityPlatformIdentity] = await Promise.all([
    readSupabase(),
    readIdentityPlatform(),
  ]);

  if (
    supabaseIdentity.status === "unavailable" ||
    identityPlatformIdentity.status === "unavailable"
  ) {
    return { ok: false, reason: "verification-unavailable" };
  }

  if (
    supabaseIdentity.status === "authenticated" &&
    identityPlatformIdentity.status === "authenticated"
  ) {
    if (supabaseIdentity.userId !== identityPlatformIdentity.userId) {
      return { ok: false, reason: "identity-mismatch" };
    }
    return {
      ok: true,
      identity: {
        userId: supabaseIdentity.userId,
        ...(supabaseIdentity.verifiedEmail &&
        identityPlatformIdentity.verifiedEmail &&
        supabaseIdentity.verifiedEmail === identityPlatformIdentity.verifiedEmail
          ? { verifiedEmail: supabaseIdentity.verifiedEmail }
          : {}),
        mode,
        assurance: "dual",
      },
    };
  }

  if (
    supabaseIdentity.status === "authenticated" &&
    identityPlatformIdentity.status === "absent" &&
    dualLegacyGraceActive(env, deps.now?.() ?? Date.now())
  ) {
    return {
      ok: true,
      identity: {
        userId: supabaseIdentity.userId,
        ...(supabaseIdentity.verifiedEmail
          ? { verifiedEmail: supabaseIdentity.verifiedEmail }
          : {}),
        mode,
        assurance: "dual-legacy-grace",
      },
    };
  }

  if (
    supabaseIdentity.status === "rejected" ||
    identityPlatformIdentity.status === "rejected"
  ) {
    return { ok: false, reason: "verification-rejected" };
  }
  return { ok: false, reason: "signed-out" };
}

/**
 * Minimal fail-closed identity projection for server actions that need only a
 * verified UID. Provider errors, rejected sessions and signed-out requests are
 * deliberately indistinguishable to callers.
 */
export async function currentBrowserUserId(
  deps: CurrentBrowserIdentityDependencies = {},
): Promise<string | null> {
  const current = await currentBrowserIdentity(deps);
  return current.ok ? current.identity.userId : null;
}
