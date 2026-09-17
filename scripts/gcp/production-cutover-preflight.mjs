#!/usr/bin/env node

/**
 * Aggregate-only, fail-closed preflight for the Supabase -> GCP authority
 * switch. It never reads secret values, user identifiers, row contents or
 * object bytes and performs no mutation.
 */

import { execFileSync } from "node:child_process";

const projectId = process.env.ACCQUI_GCP_PROJECT ?? "accqui-rewards-production";
const region = process.env.ACCQUI_GCP_REGION ?? "europe-west2";
const tenantId = process.env.ACCQUI_IDENTITY_PLATFORM_TENANT_ID?.trim() ?? "";
const platformInstance =
  process.env.ACCQUI_PLATFORM_SQL_INSTANCE ?? "accqui-platform-production";
const runtimeService =
  process.env.ACCQUI_WEB_PRODUCTION_SERVICE ?? "accqui-web-production";
const candidateService =
  process.env.ACCQUI_WEB_CANDIDATE_SERVICE ?? "accqui-web-production-candidate";
const projectNumber = process.env.ACCQUI_GCP_PROJECT_NUMBER ?? "351995872901";

const expectedBuckets = [
  `accqui-platform-production-recruitment-${projectNumber}`,
  `accqui-platform-production-property-${projectNumber}`,
  `accqui-platform-production-community-${projectNumber}`,
];

function commandJson(command, args) {
  return JSON.parse(
    execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}

function commandText(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function attempt(label, operation) {
  try {
    return { label, ok: true, value: operation() };
  } catch (error) {
    return {
      label,
      ok: false,
      error: error instanceof Error ? error.message.split("\n")[0] : "unknown error",
    };
  }
}

function envMap(service) {
  const entries = service?.spec?.template?.spec?.containers?.[0]?.env ?? [];
  return new Map(
    entries.map((entry) => [
      entry.name,
      entry.value ?? (entry.valueFrom ? "<secret>" : ""),
    ]),
  );
}

function serviceAssessment(name) {
  const service = commandJson("gcloud", [
    "run",
    "services",
    "describe",
    name,
    `--region=${region}`,
    `--project=${projectId}`,
    "--format=json",
  ]);
  const env = envMap(service);
  const image = service?.spec?.template?.spec?.containers?.[0]?.image ?? null;
  const required = {
    ACCQUI_BEARER_IDENTITY_MODE: "identity-platform",
    ACCQUI_PLATFORM_REPOSITORY_MODE: "cloud-sql",
    ACCQUI_OBJECT_STORE_MODE: "gcs",
    ACCQUI_AUTHORISATION_CONTEXT_MODE: "cloud-sql",
  };
  const flags = Object.fromEntries(
    Object.entries(required).map(([key, wanted]) => [key, {
      configured: env.has(key),
      accepted: env.get(key) === wanted,
    }]),
  );
  return {
    name,
    image,
    flags,
    hasSupabaseRuntimeCredentials:
      env.has("NEXT_PUBLIC_SUPABASE_URL") || env.has("SUPABASE_SERVICE_ROLE_KEY"),
    writesFrozen: env.get("ACCQUI_PLATFORM_WRITES_FROZEN") === "true",
    ready: Object.values(flags).every((flag) => flag.accepted),
  };
}

async function identityAssessment() {
  if (!tenantId) {
    throw new Error("ACCQUI_IDENTITY_PLATFORM_TENANT_ID is required");
  }
  const token = commandText("gcloud", ["auth", "print-access-token"]);
  const headers = {
    Authorization: `Bearer ${token}`,
    "x-goog-user-project": projectId,
  };
  const get = async (path) => {
    const response = await fetch(`https://identitytoolkit.googleapis.com${path}`, {
      headers,
      signal: AbortSignal.timeout(20_000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        `Identity Platform ${response.status}: ${payload?.error?.status ?? "UNKNOWN"}`,
      );
    }
    return payload;
  };

  const tenant = await get(`/v2/projects/${projectId}/tenants/${tenantId}`);
  if (tenant.disableAuth === true) {
    return {
      tenantId,
      enabled: false,
      googleProviderEnabled: false,
      ready: false,
    };
  }
  const providers = await get(
    `/v2/projects/${projectId}/tenants/${tenantId}/defaultSupportedIdpConfigs`,
  );
  const google = (providers.defaultSupportedIdpConfigs ?? []).find((provider) =>
    provider.name?.endsWith("/google.com"),
  );
  return {
    tenantId,
    enabled: true,
    googleProviderEnabled: google?.enabled === true,
    googleClientConfigured:
      typeof google?.clientId === "string" && google.clientId.length > 0,
    ready:
      google?.enabled === true &&
      typeof google?.clientId === "string" &&
      google.clientId.length > 0,
  };
}

const activeAccount = attempt("active_gcloud_account", () =>
  commandText("gcloud", ["auth", "list", "--filter=status:ACTIVE", "--format=value(account)"]),
);
const sql = attempt("production_platform_sql", () => {
  const instance = commandJson("gcloud", [
    "sql",
    "instances",
    "describe",
    platformInstance,
    `--project=${projectId}`,
    "--format=json",
  ]);
  return {
    name: instance.name,
    state: instance.state,
    databaseVersion: instance.databaseVersion,
    privateOnly: instance.settings?.ipConfiguration?.ipv4Enabled === false,
    deletionProtected: instance.settings?.deletionProtectionEnabled === true,
    ready:
      instance.state === "RUNNABLE" &&
      instance.settings?.ipConfiguration?.ipv4Enabled === false &&
      instance.settings?.deletionProtectionEnabled === true,
  };
});
const buckets = attempt("production_platform_buckets", () => {
  const present = new Set(
    commandText("gcloud", [
      "storage",
      "buckets",
      "list",
      `--project=${projectId}`,
      "--format=value(name)",
    ]).split("\n").filter(Boolean),
  );
  const missing = expectedBuckets.filter((bucket) => !present.has(bucket));
  return { expected: expectedBuckets.length, present: expectedBuckets.length - missing.length, missing, ready: missing.length === 0 };
});
const candidate = attempt("candidate_service", () => serviceAssessment(candidateService));
const production = attempt("production_service", () => serviceAssessment(runtimeService));
const identity = await (async () => {
  try {
    return { label: "identity_platform", ok: true, value: await identityAssessment() };
  } catch (error) {
    return {
      label: "identity_platform",
      ok: false,
      error: error instanceof Error ? error.message : "unknown error",
    };
  }
})();

const checks = [activeAccount, sql, buckets, candidate, production, identity];
const ready = checks.every((check) =>
  check.ok && (typeof check.value !== "object" || check.value?.ready !== false),
);

process.stdout.write(`${JSON.stringify({
  projectId,
  region,
  ready,
  checks,
  containsSecretValues: false,
  containsUserData: false,
}, null, 2)}\n`);

if (!ready) process.exitCode = 1;
