import "server-only";

import {
  applicationDefault,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import { getAuth, type TenantAwareAuth } from "firebase-admin/auth";

import type { IdentityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";

const APP_NAME = "accqui-identity-platform-server-session";

function identityPlatformApp(projectId: string): App {
  const existing = getApps().find((app) => app.name === APP_NAME);
  if (existing) {
    if (existing.options.projectId !== projectId) {
      throw new Error("Identity Platform server session app project mismatch.");
    }
    return existing;
  }

  return initializeApp(
    { credential: applicationDefault(), projectId },
    APP_NAME,
  );
}

export function identityPlatformTenantAuth(
  config: IdentityPlatformSessionConfig,
): TenantAwareAuth {
  return getAuth(identityPlatformApp(config.projectId))
    .tenantManager()
    .authForTenant(config.tenantId);
}
