import "server-only";

import {
  browserIdentityMode,
  browserIdentityUsesIdentityPlatform,
} from "@/lib/auth/browser-identity-mode";
import type { BrowserIdentityBootstrap } from "@/lib/auth/browser-identity-types";
import { identityPlatformServerSessionsEnabled } from "@/lib/auth/identity-platform-config";

function publicValue(value: string | undefined): string {
  return value?.trim() ?? "";
}

/**
 * Return only browser-safe configuration. Service-account credentials,
 * OAuth client secrets and Supabase service keys are never part of this type.
 */
export function browserIdentityBootstrap(
  env: NodeJS.ProcessEnv = process.env,
): BrowserIdentityBootstrap {
  const mode = browserIdentityMode(env);
  if (!browserIdentityUsesIdentityPlatform(mode)) {
    return { mode, identityPlatform: null };
  }

  const apiKey = publicValue(
    env.NEXT_PUBLIC_ACCQUI_IDENTITY_PLATFORM_API_KEY ??
      env.ACCQUI_IDENTITY_PLATFORM_WEB_API_KEY,
  );
  const tenantId = publicValue(env.ACCQUI_IDENTITY_PLATFORM_TENANT_ID);
  const googleClientId = publicValue(
    env.NEXT_PUBLIC_ACCQUI_GOOGLE_CLIENT_ID ?? env.ACCQUI_GOOGLE_OAUTH_CLIENT_ID,
  );

  // The browser path and server-session endpoint must open together. A
  // partially configured migration fails closed in the sign-in UI.
  if (!identityPlatformServerSessionsEnabled(env) || !apiKey || !tenantId) {
    return { mode, identityPlatform: null };
  }

  return {
    mode,
    identityPlatform: {
      apiKey,
      tenantId,
      googleClientId: googleClientId || null,
    },
  };
}
