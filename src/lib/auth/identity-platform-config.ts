import "server-only";

export const IDENTITY_PLATFORM_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const IDENTITY_PLATFORM_RECENT_AUTH_MAX_AGE_SECONDS = 5 * 60;

const PRODUCTION_SESSION_COOKIE = "__Host-accqui_identity_session";
const DEVELOPMENT_SESSION_COOKIE = "accqui_identity_session";
const PRODUCTION_CSRF_COOKIE = "__Host-accqui_identity_csrf";
const DEVELOPMENT_CSRF_COOKIE = "accqui_identity_csrf";

export function identityPlatformCookieNames(
  env: NodeJS.ProcessEnv = process.env,
): { session: string; csrf: string; secure: boolean } {
  const production = env.NODE_ENV === "production";
  return {
    session: production ? PRODUCTION_SESSION_COOKIE : DEVELOPMENT_SESSION_COOKIE,
    csrf: production ? PRODUCTION_CSRF_COOKIE : DEVELOPMENT_CSRF_COOKIE,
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

  const projectId = (
    env.ACCQUI_IDENTITY_PLATFORM_PROJECT_ID ?? env.GOOGLE_CLOUD_PROJECT ?? ""
  ).trim();
  const tenantId = (env.ACCQUI_IDENTITY_PLATFORM_TENANT_ID ?? "").trim();
  const production = env.NODE_ENV === "production";
  const cookieNames = identityPlatformCookieNames(env);
  const origin = exactOrigin(
    (env.ACCQUI_IDENTITY_PLATFORM_SESSION_ORIGIN ?? env.NEXT_PUBLIC_SITE_URL ?? "").trim(),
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
