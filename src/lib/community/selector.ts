import "server-only";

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
import { supabaseServer } from "@/lib/supabase/server";

type CommunityEnvironment = Readonly<Record<string, string | undefined>>;

export type CommunityRepositoryDependencies = Readonly<{
  environment?: CommunityEnvironment;
  supabase?: () => Promise<CommunityRepository>;
  cloudSql?: () => CommunityRepository;
  observer?: CommunityShadowObserver;
}>;

const PROJECT = "accqui-rewards-production";
const DATABASE = "accqui_platform";

function normalizedDatabaseUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

function target(environment: CommunityEnvironment): "staging" | "production" {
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
    instance === `${PROJECT}:europe-west2:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`;

  if (staging) return "staging";
  if (production) return "production";
  throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_TARGET_REFUSED");
}

function assertCloudSqlAuthority(environment: CommunityEnvironment): void {
  const deployment = target(environment);
  const productionApproved =
    deployment === "production" &&
    environment.ACCQUI_COMMUNITY_PRODUCTION_AUTHORITY_APPROVED === "true" &&
    environment.ACCQUI_COMMUNITY_SUPABASE_WRITE_FREEZE_CONFIRMED === "true";
  if (
    environment.ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED !== "true" ||
    environment.ACCQUI_BROWSER_IDENTITY_MODE !== "identity-platform" ||
    (deployment === "production" && !productionApproved)
  ) {
    throw new CommunityRepositoryError("COMMUNITY_CLOUDSQL_TARGET_REFUSED");
  }
}

async function supabaseRepository(): Promise<CommunityRepository> {
  return new SupabaseCommunityRepository(await supabaseServer());
}

/**
 * Provider selection for Community. Supabase remains the default authority.
 * Cloud SQL shadowing and authority each require separate, exact fail-closed
 * gates, and selecting one authority never constructs the other provider.
 */
export async function communityRepository(
  dependencies: CommunityRepositoryDependencies = {},
): Promise<CommunityRepository> {
  const environment = dependencies.environment ?? process.env;
  const mode = environment.ACCQUI_COMMUNITY_REPOSITORY_MODE?.trim() || "supabase";
  if (!["supabase", "shadow-read", "shadow", "cloud-sql"].includes(mode)) {
    throw new CommunityRepositoryError("COMMUNITY_REPOSITORY_MODE_INVALID");
  }
  const cloudSql = () =>
    dependencies.cloudSql?.() ??
    new CloudSqlCommunityRepository(communityCloudSqlPlatformRepository());

  if (mode === "cloud-sql") {
    assertCloudSqlAuthority(environment);
    return cloudSql();
  }

  if (environment.ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED === "true") {
    throw new CommunityRepositoryError("COMMUNITY_SHADOW_GATE_CLOSED");
  }

  const authoritative = await (dependencies.supabase?.() ?? supabaseRepository());

  if (mode === "supabase") return authoritative;
  if (
    environment.ACCQUI_COMMUNITY_SHADOW_READS_ENABLED !== "true" ||
    environment.ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED === "true" ||
    (target(environment) === "production" &&
      environment.ACCQUI_COMMUNITY_PRODUCTION_SHADOW_READS_APPROVED !== "true")
  ) {
    throw new CommunityRepositoryError("COMMUNITY_SHADOW_GATE_CLOSED");
  }

  const shadow = cloudSql();
  return new ShadowReadCommunityRepository(
    authoritative,
    shadow,
    dependencies.observer,
  );
}
