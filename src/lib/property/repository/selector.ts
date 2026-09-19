import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformRepository } from "@/lib/platform/platform-repository";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import {
  PropertyRepositoryError,
  canonicalPropertyActorId,
  type PropertyRepository,
} from "./contract";
import { CloudSqlPropertyRepository } from "./cloud-sql";
import { propertyPlatformRepository } from "./runtime-platform";
import { ShadowPropertyRepository, type PropertyParityLogger } from "./shadow";
import { SupabasePropertyRepository } from "./supabase";

export type PropertyRepositoryMode = "supabase" | "shadow" | "cloud-sql";
export const PROPERTY_CLOUD_SQL_READS_ENABLED =
  "ACCQUI_PROPERTY_CLOUDSQL_READS_ENABLED";
export const PROPERTY_PRODUCTION_READS_ENABLED =
  "ACCQUI_PROPERTY_REPOSITORY_PRODUCTION_ENABLED";

export type PropertyRepositoryEnvironment = Readonly<
  Record<string, string | undefined>
>;

type Factories = {
  supabase(actorId: string): PropertyRepository;
  cloudSql(actorId: string): PropertyRepository;
};

export interface PropertyRepositorySelectionOptions {
  env?: PropertyRepositoryEnvironment;
  factories?: Factories;
  parityLogger?: PropertyParityLogger;
}

function mode(env: PropertyRepositoryEnvironment): PropertyRepositoryMode {
  const value = env.ACCQUI_PROPERTY_REPOSITORY_MODE?.trim() || "supabase";
  if (value === "supabase" || value === "shadow" || value === "cloud-sql") {
    return value;
  }
  throw new PropertyRepositoryError("PROPERTY_REPOSITORY_MODE_INVALID");
}

function assertCloudSqlReadGate(env: PropertyRepositoryEnvironment): void {
  if (env[PROPERTY_CLOUD_SQL_READS_ENABLED] !== "true") {
    throw new PropertyRepositoryError("PROPERTY_CLOUD_SQL_READS_DISABLED");
  }
  if (
    env.NODE_ENV === "production" &&
    env[PROPERTY_PRODUCTION_READS_ENABLED] !== "true"
  ) {
    throw new PropertyRepositoryError("PROPERTY_CLOUD_SQL_PRODUCTION_DISABLED");
  }
}

function runtimeFactories(): Factories {
  return {
    supabase: (actorId) =>
      new SupabasePropertyRepository(
        actorId,
        supabaseAdmin() as SupabaseClient<Database>,
      ),
    cloudSql: (actorId) =>
      new CloudSqlPropertyRepository(
        actorId,
        propertyPlatformRepository() as PlatformRepository,
      ),
  };
}

/** Default-off selector. Merely deploying this code moves no read traffic. */
export function propertyRepositoryForActor(
  userId: string,
  options: PropertyRepositorySelectionOptions = {},
): PropertyRepository {
  const actorId = canonicalPropertyActorId(userId);
  const env = options.env ?? process.env;
  const selectedMode = mode(env);
  const factories = options.factories ?? runtimeFactories();
  if (selectedMode === "supabase") return factories.supabase(actorId);

  assertCloudSqlReadGate(env);
  const cloudSql = factories.cloudSql(actorId);
  return selectedMode === "shadow"
    ? new ShadowPropertyRepository(
        factories.supabase(actorId),
        cloudSql,
        options.parityLogger,
      )
    : cloudSql;
}
