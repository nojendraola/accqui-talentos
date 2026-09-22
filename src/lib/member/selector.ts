import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { CloudSqlMemberReadRepository } from "./cloud-sql";
import {
  MemberRepositoryError,
  type MemberReadRepository,
} from "./contract";
import { memberPlatformRepository } from "./runtime-platform";
import {
  ShadowMemberReadRepository,
  type MemberShadowObserver,
} from "./shadow";
import { SupabaseMemberReadRepository } from "./supabase";

export type MemberReadMode = "supabase" | "shadow";
export type MemberRepositoryEnvironment = Readonly<
  Record<string, string | undefined>
>;

type MemberRepositoryFactories = Readonly<{
  supabase(): MemberReadRepository;
  cloudSql(): MemberReadRepository;
}>;

export type MemberRepositoryOptions = Readonly<{
  environment?: MemberRepositoryEnvironment;
  factories?: MemberRepositoryFactories;
  observer?: MemberShadowObserver;
}>;

const PROJECT = "accqui-rewards-production";
const DATABASE = "accqui_platform";
const REGION = "europe-west2";

function normalizedDatabaseUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

export function resolveMemberReadMode(
  environment: MemberRepositoryEnvironment = process.env,
): MemberReadMode {
  const mode = environment.ACCQUI_MEMBER_READ_MODE?.trim() || "supabase";
  if (mode === "supabase") return mode;
  if (
    mode !== "shadow" ||
    environment.ACCQUI_MEMBER_CLOUDSQL_SHADOW_ENABLED !== "true" ||
    environment.ACCQUI_MEMBER_CLOUDSQL_WRITES_ENABLED === "true" ||
    environment.GOOGLE_CLOUD_PROJECT !== PROJECT ||
    environment.ACCQUI_PLATFORM_SQL_DATABASE !== DATABASE
  ) {
    throw new MemberRepositoryError("MEMBER_SHADOW_CONFIGURATION_INVALID");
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
    environment.ACCQUI_MEMBER_PRODUCTION_SHADOW_READS_APPROVED === "true" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`;
  if (!staging && !production) {
    throw new MemberRepositoryError("MEMBER_SHADOW_CONFIGURATION_INVALID");
  }
  return mode;
}

function runtimeFactories(): MemberRepositoryFactories {
  return {
    supabase: () =>
      new SupabaseMemberReadRepository(
        supabaseAdmin() as SupabaseClient<Database>,
      ),
    cloudSql: () =>
      new CloudSqlMemberReadRepository(memberPlatformRepository()),
  };
}

/**
 * Supabase is always authoritative. Shadow mode compares a gated, actor-bound
 * Cloud SQL read and never exposes that target result to the caller.
 */
export function memberReadRepository(
  options: MemberRepositoryOptions = {},
): MemberReadRepository {
  const environment = options.environment ?? process.env;
  const factories = options.factories ?? runtimeFactories();
  if (resolveMemberReadMode(environment) === "supabase") {
    return factories.supabase();
  }
  return new ShadowMemberReadRepository(
    factories.supabase(),
    factories.cloudSql(),
    options.observer,
  );
}
