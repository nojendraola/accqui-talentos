import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { CloudSqlAdminShellReadRepository } from "./cloud-sql";
import {
  AdminShellRepositoryError,
  type AdminShellReadRepository,
} from "./contract";
import { adminShellPlatformRepository } from "./runtime-platform";
import {
  ShadowAdminShellReadRepository,
  type AdminShellShadowObserver,
} from "./shadow";
import { SupabaseAdminShellReadRepository } from "./supabase";

export type AdminShellReadMode = "supabase" | "shadow" | "cloud-sql";
type AdminShellEnvironment = Readonly<Record<string, string | undefined>>;

type AdminShellFactories = Readonly<{
  supabase(): AdminShellReadRepository;
  cloudSql(): AdminShellReadRepository;
}>;

export type AdminShellRepositoryOptions = Readonly<{
  environment?: AdminShellEnvironment;
  factories?: AdminShellFactories;
  observer?: AdminShellShadowObserver;
}>;

const PROJECT = "accqui-rewards-production";
const DATABASE = "accqui_platform";
const REGION = "europe-west2";

function normalizedDatabaseUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

function target(environment: AdminShellEnvironment): "staging" | "production" {
  if (
    environment.GOOGLE_CLOUD_PROJECT !== PROJECT ||
    environment.ACCQUI_PLATFORM_SQL_DATABASE !== DATABASE
  ) {
    throw new AdminShellRepositoryError(
      "ADMIN_SHELL_CLOUDSQL_TARGET_REFUSED",
    );
  }
  const instance = environment.ACCQUI_PLATFORM_SQL_INSTANCE;
  const user = normalizedDatabaseUser(environment.ACCQUI_PLATFORM_SQL_USER);
  if (
    environment.ACCQUI_DEPLOYMENT_ENVIRONMENT === "staging" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-staging` &&
    user === `accqui-platform-runtime-stg@${PROJECT}.iam`
  ) {
    return "staging";
  }
  if (
    environment.ACCQUI_DEPLOYMENT_ENVIRONMENT === "production" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`
  ) {
    return "production";
  }
  throw new AdminShellRepositoryError("ADMIN_SHELL_CLOUDSQL_TARGET_REFUSED");
}

function runtimeFactories(): AdminShellFactories {
  return {
    supabase: () =>
      new SupabaseAdminShellReadRepository(
        supabaseAdmin() as SupabaseClient<Database>,
      ),
    cloudSql: () =>
      new CloudSqlAdminShellReadRepository(adminShellPlatformRepository()),
  };
}

export function resolveAdminShellReadMode(
  environment: AdminShellEnvironment = process.env,
): AdminShellReadMode {
  const mode = environment.ACCQUI_ADMIN_SHELL_READ_MODE?.trim() || "supabase";
  if (mode !== "supabase" && mode !== "shadow" && mode !== "cloud-sql") {
    throw new AdminShellRepositoryError("ADMIN_SHELL_MODE_INVALID");
  }
  if (mode === "supabase") return mode;

  const deployment = target(environment);
  if (mode === "shadow") {
    if (
      environment.ACCQUI_ADMIN_SHELL_SHADOW_READS_ENABLED !== "true" ||
      (deployment === "production" &&
        environment.ACCQUI_ADMIN_SHELL_PRODUCTION_SHADOW_READS_APPROVED !==
          "true")
    ) {
      throw new AdminShellRepositoryError("ADMIN_SHELL_SHADOW_GATE_CLOSED");
    }
    return mode;
  }

  if (
    deployment !== "staging" ||
    environment.ACCQUI_ADMIN_SHELL_CLOUDSQL_AUTHORITY_ENABLED !== "true" ||
    environment.ACCQUI_BROWSER_IDENTITY_MODE !== "identity-platform"
  ) {
    throw new AdminShellRepositoryError(
      "ADMIN_SHELL_CLOUDSQL_TARGET_REFUSED",
    );
  }
  return mode;
}

/**
 * Supabase remains the default. Selecting Cloud SQL authority is staging-only,
 * requires Identity Platform and never constructs a Supabase client.
 */
export function adminShellReadRepository(
  options: AdminShellRepositoryOptions = {},
): AdminShellReadRepository {
  const environment = options.environment ?? process.env;
  const factories = options.factories ?? runtimeFactories();
  const mode = resolveAdminShellReadMode(environment);
  if (mode === "supabase") return factories.supabase();
  if (mode === "cloud-sql") return factories.cloudSql();
  return new ShadowAdminShellReadRepository(
    factories.supabase(),
    factories.cloudSql(),
    options.observer,
  );
}
