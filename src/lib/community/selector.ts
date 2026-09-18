import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { communityCloudSqlPlatformRepository } from "@/lib/community/cloud-sql-pool";
import { CloudSqlCommunityRepository } from "@/lib/community/cloud-sql-repository";
import {
  CommunityRepositoryError,
  SupabaseCommunityRepository,
} from "@/lib/community/repository";
import {
  ShadowReadCommunityRepository,
  type CommunityShadowObserver,
} from "@/lib/community/shadow-repository";
import type { CommunityRepository } from "@/lib/community/types";

type CommunityEnvironment = Readonly<Record<string, string | undefined>>;

export type CommunityRepositoryDependencies = Readonly<{
  environment?: CommunityEnvironment;
  cloudSql?: () => CommunityRepository;
  observer?: CommunityShadowObserver;
}>;

const PROJECT = "accqui-rewards-production";
const DATABASE = "accqui_platform";

function normalizedDatabaseUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

function assertShadowTarget(environment: CommunityEnvironment): void {
  const deployment = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT?.trim();
  const project = environment.GOOGLE_CLOUD_PROJECT?.trim();
  const instance = environment.ACCQUI_PLATFORM_SQL_INSTANCE?.trim();
  const database = environment.ACCQUI_PLATFORM_SQL_DATABASE?.trim();
  const user = normalizedDatabaseUser(environment.ACCQUI_PLATFORM_SQL_USER);

  if (project !== PROJECT || database !== DATABASE) {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_TARGET_REFUSED");
  }

  const staging =
    deployment === "staging" &&
    instance === `${PROJECT}:europe-west2:accqui-platform-staging` &&
    user === `accqui-platform-runtime-stg@${PROJECT}.iam`;
  const production =
    deployment === "production" &&
    environment.ACCQUI_COMMUNITY_PRODUCTION_SHADOW_READS_APPROVED === "true" &&
    instance === `${PROJECT}:europe-west2:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`;

  if (!staging && !production) {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_TARGET_REFUSED");
  }
}

/**
 * Provider selection for Community. Supabase is the only authority and writer.
 * Cloud SQL is reachable solely in explicitly gated read-shadow mode.
 */
export function communityRepository(
  supabase: SupabaseClient<Database>,
  dependencies: CommunityRepositoryDependencies = {},
): CommunityRepository {
  const environment = dependencies.environment ?? process.env;
  const mode = environment.ACCQUI_COMMUNITY_REPOSITORY_MODE?.trim() || "supabase";
  const authoritative = new SupabaseCommunityRepository(supabase);

  if (mode === "supabase") return authoritative;
  if (mode !== "shadow-read" && mode !== "shadow") {
    throw new CommunityRepositoryError("COMMUNITY_REPOSITORY_MODE_INVALID");
  }
  if (
    environment.ACCQUI_COMMUNITY_SHADOW_READS_ENABLED !== "true" ||
    environment.ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED === "true"
  ) {
    throw new CommunityRepositoryError("COMMUNITY_SHADOW_GATE_CLOSED");
  }
  assertShadowTarget(environment);

  const shadow =
    dependencies.cloudSql?.() ??
    new CloudSqlCommunityRepository(communityCloudSqlPlatformRepository());
  return new ShadowReadCommunityRepository(
    authoritative,
    shadow,
    dependencies.observer,
  );
}
