import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { platformCloudSqlExecutor } from "@/lib/platform/cloud-sql";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { CloudSqlMessagingRepository } from "./cloud-sql";
import type { MessagingRepository } from "./contract";
import { MessagingRepositoryError } from "./contract";
import { SupabaseMessagingRepository } from "./supabase";

export type MessagingStore = "supabase" | "cloud-sql";
export type MessagingEnvironment = Readonly<Record<string, string | undefined>>;
type MessagingSurface = "main" | "careers" | "rewards";

const PROJECT = "accqui-rewards-production";
const DATABASE = "accqui_platform";
const REGION = "europe-west2";

function normalizedUser(value: string | undefined): string {
  return value?.trim().replace(/\.gserviceaccount\.com$/u, "") ?? "";
}

function messagingSurface(environment: MessagingEnvironment): MessagingSurface {
  const configured = (
    environment.ACCQUI_PRODUCT_SURFACE ??
    environment.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE ??
    "main"
  ).trim().toLowerCase();
  return configured === "careers" || configured === "rewards" ? configured : "main";
}

export function resolveMessagingStore(
  environment: MessagingEnvironment = process.env,
): MessagingStore {
  const surface = messagingSurface(environment);
  const store = (
    surface === "rewards"
      ? environment.ACCQUI_REWARDS_MESSAGING_STORE ?? environment.ACCQUI_MESSAGING_STORE
      : environment.ACCQUI_MESSAGING_STORE
  )?.trim() || "supabase";
  if (store === "supabase") return store;
  if (
    surface !== "rewards" ||
    store !== "cloud-sql" ||
    environment.ACCQUI_MESSAGING_CLOUDSQL_ENABLED !== "true" ||
    environment.ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED !== "true" ||
    environment.GOOGLE_CLOUD_PROJECT !== PROJECT ||
    environment.ACCQUI_PLATFORM_SQL_DATABASE !== DATABASE
  ) {
    throw new MessagingRepositoryError("MESSAGING_CONFIGURATION_INVALID");
  }

  const deployment = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT;
  const instance = environment.ACCQUI_PLATFORM_SQL_INSTANCE;
  const user = normalizedUser(environment.ACCQUI_PLATFORM_SQL_USER);
  const staging =
    deployment === "staging" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-staging` &&
    user === `accqui-platform-runtime-stg@${PROJECT}.iam`;
  const production =
    deployment === "production" &&
    environment.ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED === "true" &&
    instance === `${PROJECT}:${REGION}:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${PROJECT}.iam`;
  if (!staging && !production) {
    throw new MessagingRepositoryError("MESSAGING_CONFIGURATION_INVALID");
  }
  return store;
}

export function messagingRepository(
  environment: MessagingEnvironment = process.env,
): MessagingRepository {
  if (resolveMessagingStore(environment) === "cloud-sql") {
    return new CloudSqlMessagingRepository(platformCloudSqlExecutor());
  }
  return new SupabaseMessagingRepository(
    supabaseAdmin() as SupabaseClient<Database>,
  );
}
