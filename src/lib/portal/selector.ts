import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { CloudSqlAccountPortalReadRepository } from "./cloud-sql";
import {
  PortalRepositoryError,
  type AccountPortalReadRepository,
} from "./contract";
import { accountPortalPlatformRepository } from "./runtime-platform";
import {
  ShadowAccountPortalReadRepository,
  type PortalShadowObserver,
} from "./shadow";
import { SupabaseAccountPortalReadRepository } from "./supabase";

export type PortalReadMode = "supabase" | "shadow";
export type PortalRepositoryEnvironment = Readonly<
  Record<string, string | undefined>
>;

type PortalRepositoryFactories = Readonly<{
  supabase(): AccountPortalReadRepository;
  cloudSql(): AccountPortalReadRepository;
}>;

export type AccountPortalRepositoryOptions = Readonly<{
  environment?: PortalRepositoryEnvironment;
  factories?: PortalRepositoryFactories;
  observer?: PortalShadowObserver;
}>;

const PROJECT = "accqui-rewards-production";
const DATABASE = "accqui_platform";
const REGION = "europe-west2";

function normalizedDatabaseUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

export function resolvePortalReadMode(
  environment: PortalRepositoryEnvironment = process.env,
): PortalReadMode {
  const mode = environment.ACCQUI_PORTAL_READ_MODE?.trim() || "supabase";
  if (mode === "supabase") return mode;
  if (mode !== "shadow") {
    throw new PortalRepositoryError("PORTAL_SHADOW_CONFIGURATION_INVALID");
  }
  if (
    environment.ACCQUI_PORTAL_CLOUDSQL_SHADOW_ENABLED !== "true" ||
    environment.ACCQUI_PORTAL_CLOUDSQL_WRITES_ENABLED === "true" ||
    environment.GOOGLE_CLOUD_PROJECT !== PROJECT ||
    environment.ACCQUI_PLATFORM_SQL_DATABASE !== DATABASE
  ) {
    throw new PortalRepositoryError("PORTAL_SHADOW_CONFIGURATION_INVALID");
  }

  const deployment = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT;
  const instance = environment.ACCQUI_PLATFORM_SQL_INSTANCE;
  const user = normalizedDatabaseUser(environment.ACCQUI_PLATFORM_SQL_USER);
  const staging =
    deployment === "staging" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-staging` &&
    user === `accqui-platform-runtime-stg@${PROJECT}.iam`;
  const production =
    deployment === "production" &&
    environment.ACCQUI_PORTAL_PRODUCTION_SHADOW_READS_APPROVED === "true" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`;
  if (!staging && !production) {
    throw new PortalRepositoryError("PORTAL_SHADOW_CONFIGURATION_INVALID");
  }
  return mode;
}

function runtimeFactories(): PortalRepositoryFactories {
  return {
    supabase: () =>
      new SupabaseAccountPortalReadRepository(
        supabaseAdmin() as SupabaseClient<Database>,
      ),
    cloudSql: () =>
      new CloudSqlAccountPortalReadRepository(accountPortalPlatformRepository()),
  };
}

/**
 * Supabase is always the authority and sole writer. The only migration mode is
 * a gated Cloud SQL comparison whose result can never reach the caller.
 */
export function accountPortalReadRepository(
  options: AccountPortalRepositoryOptions = {},
): AccountPortalReadRepository {
  const environment = options.environment ?? process.env;
  const factories = options.factories ?? runtimeFactories();
  if (resolvePortalReadMode(environment) === "supabase") {
    return factories.supabase();
  }
  return new ShadowAccountPortalReadRepository(
    factories.supabase(),
    factories.cloudSql(),
    options.observer,
  );
}
