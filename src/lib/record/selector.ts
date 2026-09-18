import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { CloudSqlRecordReadRepository } from "./cloud-sql";
import {
  RecordRepositoryError,
  type RecordReadRepository,
} from "./contract";
import {
  recordInvitationExecutor,
  recordPlatformRepository,
} from "./runtime-platform";
import {
  ShadowRecordReadRepository,
  type RecordShadowObserver,
} from "./shadow";
import { SupabaseRecordReadRepository } from "./supabase";

export type RecordReadMode = "supabase" | "shadow";
export type RecordRepositoryEnvironment = Readonly<
  Record<string, string | undefined>
>;

type RecordRepositoryFactories = Readonly<{
  supabase(): RecordReadRepository;
  cloudSql(): RecordReadRepository;
}>;

export type RecordRepositoryOptions = Readonly<{
  environment?: RecordRepositoryEnvironment;
  factories?: RecordRepositoryFactories;
  observer?: RecordShadowObserver;
}>;

const PROJECT = "accqui-rewards-production";
const DATABASE = "accqui_platform";
const REGION = "europe-west2";

function normalizedDatabaseUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

export function resolveRecordReadMode(
  environment: RecordRepositoryEnvironment = process.env,
): RecordReadMode {
  const mode = environment.ACCQUI_RECORD_READ_MODE?.trim() || "supabase";
  if (mode === "supabase") return mode;
  if (mode !== "shadow") {
    throw new RecordRepositoryError("RECORD_SHADOW_CONFIGURATION_INVALID");
  }
  if (
    environment.ACCQUI_RECORD_CLOUDSQL_SHADOW_ENABLED !== "true" ||
    environment.ACCQUI_RECORD_CLOUDSQL_WRITES_ENABLED === "true" ||
    environment.GOOGLE_CLOUD_PROJECT !== PROJECT ||
    environment.ACCQUI_PLATFORM_SQL_DATABASE !== DATABASE
  ) {
    throw new RecordRepositoryError("RECORD_SHADOW_CONFIGURATION_INVALID");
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
    environment.ACCQUI_RECORD_PRODUCTION_SHADOW_READS_APPROVED === "true" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`;
  if (!staging && !production) {
    throw new RecordRepositoryError("RECORD_SHADOW_CONFIGURATION_INVALID");
  }
  return mode;
}

function runtimeFactories(
  userDb: SupabaseClient<Database>,
): RecordRepositoryFactories {
  return {
    supabase: () =>
      new SupabaseRecordReadRepository(
        userDb,
        supabaseAdmin() as SupabaseClient<Database>,
      ),
    cloudSql: () =>
      new CloudSqlRecordReadRepository(
        recordPlatformRepository(),
        recordInvitationExecutor(),
      ),
  };
}

/** Supabase is always returned; Cloud SQL can only observe and compare. */
export function recordReadRepository(
  userDb: SupabaseClient<Database>,
  options: RecordRepositoryOptions = {},
): RecordReadRepository {
  const environment = options.environment ?? process.env;
  const factories = options.factories ?? runtimeFactories(userDb);
  if (resolveRecordReadMode(environment) === "supabase") {
    return factories.supabase();
  }
  return new ShadowRecordReadRepository(
    factories.supabase(),
    factories.cloudSql(),
    options.observer,
  );
}
