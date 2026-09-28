import "server-only";

import {
  productCanonicalOrigin,
  productCookieName,
  productIdentityPlatformProjectId,
  productIdentityPlatformTenantId,
  productSurfaceFromEnv,
} from "@/lib/product-surface";

export const IDENTITY_PLATFORM_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const IDENTITY_PLATFORM_RECENT_AUTH_MAX_AGE_SECONDS = 5 * 60;

export function identityPlatformCookieNames(
  env: NodeJS.ProcessEnv = process.env,
): { session: string; csrf: string; secure: boolean } {
  const production = env.NODE_ENV === "production";
  const surface = productSurfaceFromEnv(env);
  const configuredSessionName = (
    surface === "careers"
      ? env.ACCQUI_CAREERS_IDENTITY_PLATFORM_SESSION_COOKIE_NAME
      : surface === "rewards"
        ? env.ACCQUI_REWARDS_IDENTITY_PLATFORM_SESSION_COOKIE_NAME
        : env.ACCQUI_IDENTITY_PLATFORM_SESSION_COOKIE_NAME
  )?.trim();

  // Firebase Hosting only forwards the reserved `__session` cookie to a
  // rewritten Cloud Run service. Keep the safer product-scoped __Host- name
  // everywhere else, and allow only that one explicit hosting override. The
  // Careers and Rewards origins remain isolated by host even when both use the
  // reserved name.
  if (configuredSessionName && configuredSessionName !== "__session") {
    throw new IdentityPlatformSessionConfigurationError();
  }
  return {
    session: configuredSessionName ?? productCookieName(surface, "identity-session", production),
    csrf: productCookieName(surface, "identity-csrf", production),
    secure: production,
  };
}

export interface IdentityPlatformSessionConfig {
  projectId: string;
  tenantId: string;
  origin: string;
  sessionCookieName: string;
  csrfCookieName: string;
  secureCookies: boolean;
  sessionTtlMs: number;
  recentAuthMaxAgeSeconds: number;
}

export class IdentityPlatformSessionConfigurationError extends Error {
  constructor() {
    super("Identity Platform server sessions are not configured.");
    this.name = "IdentityPlatformSessionConfigurationError";
  }
}

function exactOrigin(value: string, production: boolean): string | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      return null;
    }
    if (production && url.protocol !== "https:") return null;
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Only the exact string `true` opens this otherwise-dark endpoint family. */
export function identityPlatformServerSessionsEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.ACCQUI_IDENTITY_PLATFORM_SERVER_SESSIONS_ENABLED === "true";
}

/**
 * Resolve the complete server-session contract. A partially configured enabled
 * deployment fails closed instead of silently borrowing a project or origin.
 */
export function identityPlatformSessionConfig(
  env: NodeJS.ProcessEnv = process.env,
): IdentityPlatformSessionConfig | null {
  if (!identityPlatformServerSessionsEnabled(env)) return null;

  const projectId = productIdentityPlatformProjectId(env);
  const surface = productSurfaceFromEnv(env);
  const tenantId = productIdentityPlatformTenantId(env);
  const production = env.NODE_ENV === "production";
  const cookieNames = identityPlatformCookieNames(env);
  const origin = exactOrigin(
    ((surface === "careers"
      ? env.ACCQUI_CAREERS_IDENTITY_PLATFORM_SESSION_ORIGIN
      : surface === "rewards"
        ? env.ACCQUI_REWARDS_IDENTITY_PLATFORM_SESSION_ORIGIN
        : env.ACCQUI_IDENTITY_PLATFORM_SESSION_ORIGIN
    ) ?? productCanonicalOrigin(env)).trim(),
    production,
  );

  if (!projectId || !tenantId || !origin) {
    throw new IdentityPlatformSessionConfigurationError();
  }

  return {
    projectId,
    tenantId,
    origin,
    sessionCookieName: cookieNames.session,
    csrfCookieName: cookieNames.csrf,
    secureCookies: cookieNames.secure,
    sessionTtlMs: IDENTITY_PLATFORM_SESSION_TTL_MS,
    recentAuthMaxAgeSeconds: IDENTITY_PLATFORM_RECENT_AUTH_MAX_AGE_SECONDS,
  };
}
