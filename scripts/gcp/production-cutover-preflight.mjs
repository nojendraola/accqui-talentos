#!/usr/bin/env node

/**
 * Aggregate-only, fail-closed preflight for the Supabase -> GCP authority
 * switch. Every gcloud operation is a describe/list/get. It never requests
 * Secret Manager payloads, emits configuration values or user identifiers, or
 * mutates cloud resources.
 */

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const AUTHORITY_TARGETS = Object.freeze({
  ACCQUI_BEARER_IDENTITY_MODE: "identity-platform",
  ACCQUI_PLATFORM_REPOSITORY_MODE: "cloud-sql",
  ACCQUI_OBJECT_STORE_MODE: "gcs",
  ACCQUI_AUTHORISATION_CONTEXT_MODE: "cloud-sql",
});

export const FORBIDDEN_PROJECT_ROLES = Object.freeze([
  "roles/owner",
  "roles/editor",
  "roles/cloudsql.admin",
  "roles/iam.serviceAccountAdmin",
  "roles/secretmanager.admin",
  "roles/secretmanager.secretAccessor",
  "roles/storage.admin",
  "roles/firebaseauth.admin",
]);

const SAFE_DEFAULT = "supabase";
const REQUIRED_RUNTIME_ROLES = Object.freeze([
  "roles/logging.logWriter",
  "roles/monitoring.metricWriter",
  "roles/cloudtrace.agent",
]);
const REQUIRED_SQL_ROLES = Object.freeze([
  "roles/cloudsql.client",
  "roles/cloudsql.instanceUser",
]);
const PUBLIC_MEMBERS = new Set(["allUsers", "allAuthenticatedUsers"]);

function parseDurationSeconds(value) {
  if (typeof value === "number") return value;
  const match = typeof value === "string" ? value.match(/^(\d+)s?$/) : null;
  return match ? Number(match[1]) : 0;
}

function bindingHasMember(binding, member) {
  return (binding?.members ?? []).includes(member);
}

function bindingHasExactSqlCondition(binding, config) {
  return (
    binding?.condition?.title === "accqui-platform-production-only" &&
    binding?.condition?.expression ===
      `resource.name == 'projects/${config.projectId}/instances/${config.platformInstance}' && resource.service == 'sqladmin.googleapis.com'`
  );
}

export function classifyCommandFailure(error) {
  const stderr = String(error?.stderr ?? "");
  if (/NOT_FOUND|not found|does not exist|404/i.test(stderr)) return "missing";
  if (/PERMISSION_DENIED|permission denied|forbidden|403/i.test(stderr)) return "denied";
  if (/UNAUTHENTICATED|login required|no active account|401/i.test(stderr)) {
    return "unauthenticated";
  }
  if (/DEADLINE_EXCEEDED|UNAVAILABLE|timed out|timeout|503/i.test(stderr)) {
    return "unavailable";
  }
  return "error";
}

export function assessAuthorityEnvironment(service) {
  const entries = service?.spec?.template?.spec?.containers?.[0]?.env ?? [];
  const env = new Map(
    entries.map((entry) => [
      entry.name,
      entry.value ?? (entry.valueFrom ? "<secret-reference>" : ""),
    ]),
  );
  const flags = {};

  for (const [name, target] of Object.entries(AUTHORITY_TARGETS)) {
    const configured = env.has(name);
    const value = env.get(name);
    const state = !configured
      ? "absent"
      : value === SAFE_DEFAULT
        ? "safe-default"
        : value === target
          ? "active"
          : "invalid";
    flags[name] = { configured, state };
  }

  const values = Object.values(flags);
  return {
    flags,
    defaultOff: values.every((flag) =>
      flag.state === "absent" || flag.state === "safe-default"),
    active: values.every((flag) => flag.state === "active"),
    writesFrozen: env.get("ACCQUI_PLATFORM_WRITES_FROZEN") === "true",
    hasLegacySupabaseRuntimeReferences:
      env.has("NEXT_PUBLIC_SUPABASE_URL") ||
      env.has("SUPABASE_SERVICE_ROLE_KEY"),
    imageConfigured:
      typeof service?.spec?.template?.spec?.containers?.[0]?.image === "string",
  };
}

export function assessSqlInstance(instance, config) {
  const backup = instance?.settings?.backupConfiguration ?? {};
  const ip = instance?.settings?.ipConfiguration ?? {};
  const retainedBackups = Number(
    backup?.backupRetentionSettings?.retainedBackups ?? 0,
  );
  const controls = {
    exactPlatformBoundary:
      instance?.name === config.platformInstance &&
      config.platformInstance === "accqui-platform-production" &&
      config.platformDatabase === "accqui_platform",
    runnable: instance?.state === "RUNNABLE",
    postgres17: instance?.databaseVersion === "POSTGRES_17",
    region: instance?.region === config.region,
    highAvailability: instance?.settings?.availabilityType === "REGIONAL",
    privateIpOnly:
      ip.ipv4Enabled === false &&
      typeof ip.privateNetwork === "string" &&
      ip.privateNetwork.endsWith(`/networks/${config.network}`),
    encryptedOnly: ip.sslMode === "ENCRYPTED_ONLY",
    backups: backup.enabled === true && retainedBackups >= 14,
    pointInTimeRecovery: backup.pointInTimeRecoveryEnabled === true,
    deletionProtection: instance?.settings?.deletionProtectionEnabled === true,
    storageAutoResize: instance?.settings?.storageAutoResize === true,
    iamDatabaseAuthentication: (instance?.settings?.databaseFlags ?? []).some(
      (flag) => flag.name === "cloudsql.iam_authentication" && flag.value === "on",
    ),
  };
  return { controls, ready: Object.values(controls).every(Boolean) };
}

export function assessBucket(bucket, policy, config, members) {
  const bindings = policy?.bindings ?? [];
  const publicPrincipals = bindings.some((binding) =>
    (binding.members ?? []).some((member) => PUBLIC_MEMBERS.has(member)),
  );
  const hasBinding = (member, role) =>
    bindings.some(
      (binding) => binding.role === role && bindingHasMember(binding, member),
    );
  const controls = {
    region: bucket?.location === config.region.toUpperCase(),
    uniformAccess:
      bucket?.uniform_bucket_level_access === true ||
      bucket?.iamConfiguration?.uniformBucketLevelAccess?.enabled === true,
    publicAccessPrevention:
      bucket?.public_access_prevention === "enforced" ||
      bucket?.iamConfiguration?.publicAccessPrevention === "enforced",
    softDelete:
      parseDurationSeconds(
        bucket?.soft_delete_policy?.retentionDurationSeconds ??
          bucket?.softDeletePolicy?.retentionDurationSeconds,
      ) >=
      14 * 24 * 60 * 60,
    noPublicPrincipal: !publicPrincipals,
    migrationObjectAdmin: hasBinding(
      members.migration,
      "roles/storage.objectAdmin",
    ),
    runtimeObjectUser: hasBinding(members.runtime, "roles/storage.objectUser"),
  };
  return { controls, ready: Object.values(controls).every(Boolean) };
}

export function assessProjectIam(policy, config, members) {
  const bindings = policy?.bindings ?? [];
  const platformMembers = [members.migration, members.runtime];
  const forbiddenRoles = new Set(FORBIDDEN_PROJECT_ROLES);
  const forbiddenBindings = bindings.filter(
    (binding) =>
      (forbiddenRoles.has(binding.role) ||
        /^roles\/[^/]+\.admin$/i.test(binding.role ?? "")) &&
      platformMembers.some((member) => bindingHasMember(binding, member)),
  ).length;

  const sqlChecks = {};
  for (const member of platformMembers) {
    const principal = member === members.runtime ? "runtime" : "migration";
    sqlChecks[principal] = Object.fromEntries(
      REQUIRED_SQL_ROLES.map((role) => [
        role,
        bindings.some(
          (binding) =>
            binding.role === role &&
            bindingHasMember(binding, member) &&
            bindingHasExactSqlCondition(binding, config),
        ),
      ]),
    );
  }

  const runtimeRoles = Object.fromEntries(
    REQUIRED_RUNTIME_ROLES.map((role) => [
      role,
      bindings.some(
        (binding) =>
          binding.role === role &&
          !binding.condition &&
          bindingHasMember(binding, members.runtime),
      ),
    ]),
  );
  const unconditionalSqlBindings = bindings.filter(
    (binding) =>
      REQUIRED_SQL_ROLES.includes(binding.role) &&
      platformMembers.some((member) => bindingHasMember(binding, member)) &&
      !binding.condition,
  ).length;
  const unexpectedSqlBindings = bindings.filter(
    (binding) =>
      REQUIRED_SQL_ROLES.includes(binding.role) &&
      platformMembers.some((member) => bindingHasMember(binding, member)) &&
      !bindingHasExactSqlCondition(binding, config),
  ).length;
  const broadImpersonationBindings = bindings.filter(
    (binding) =>
      binding.role === "roles/iam.serviceAccountTokenCreator" &&
      (binding.members ?? []).some(
        (member) =>
          !member.startsWith("user:") &&
          !member.startsWith("serviceAccount:"),
      ),
  ).length;
  const required = [
    ...Object.values(sqlChecks.runtime),
    ...Object.values(sqlChecks.migration),
    ...Object.values(runtimeRoles),
  ];
  return {
    forbiddenBindings,
    unconditionalSqlBindings,
    unexpectedSqlBindings,
    broadImpersonationBindings,
    sqlChecks,
    runtimeRoles,
    ready:
      forbiddenBindings === 0 &&
      unconditionalSqlBindings === 0 &&
      unexpectedSqlBindings === 0 &&
      broadImpersonationBindings === 0 &&
      required.every(Boolean),
  };
}

export function assessServiceAccountPolicy(policy) {
  const tokenCreator = (policy?.bindings ?? []).filter(
    (binding) => binding.role === "roles/iam.serviceAccountTokenCreator",
  );
  const memberCount = tokenCreator.reduce(
    (total, binding) => total + (binding.members ?? []).length,
    0,
  );
  const narrow = tokenCreator.every((binding) =>
    (binding.members ?? []).every(
      (member) =>
        member.startsWith("user:") || member.startsWith("serviceAccount:"),
    ),
  );
  return { tokenCreatorMemberCount: memberCount, narrow, ready: narrow };
}

export function assessIdentityTenant(tenant, provider, cohort, staging) {
  const signupLocked =
    tenant?.client?.permissions?.disabledUserSignup === true;
  const controls = {
    authenticationEnabled: tenant?.disableAuth !== true,
    clientSignupLocked: signupLocked,
    anonymousSignupDisabled: tenant?.enableAnonymousUser !== true,
    passwordSigninAvailable: tenant?.allowPasswordSignup === true,
    googleProviderEnabled: provider?.enabled === true,
    googleClientConfigured:
      typeof provider?.clientId === "string" && provider.clientId.length > 0,
    stagingCohort:
      !staging || (cohort?.total === 302 && cohort?.disabled === 301),
  };
  return { controls, ready: Object.values(controls).every(Boolean) };
}

export function aggregateUserCohort(pages) {
  let total = 0;
  let disabled = 0;
  for (const page of pages) {
    for (const user of page?.users ?? []) {
      total += 1;
      if (user.disabled === true) disabled += 1;
    }
  }
  return { total, disabled, active: total - disabled };
}

export function assessSqlIamUsers(users, expectedUsernames) {
  const iamUsers = new Set(
    (users ?? [])
      .filter((user) => user.type === "CLOUD_IAM_SERVICE_ACCOUNT")
      .map((user) => user.name),
  );
  const present = expectedUsernames.filter((username) => iamUsers.has(username));
  return {
    expected: expectedUsernames.length,
    present: present.length,
    ready: present.length === expectedUsernames.length,
  };
}

function makeConfig(env) {
  const projectId = env.ACCQUI_GCP_PROJECT ?? "accqui-rewards-production";
  const projectNumber = env.ACCQUI_GCP_PROJECT_NUMBER ?? "351995872901";
  const phase = env.ACCQUI_PREFLIGHT_PHASE ?? "foundation";
  return {
    projectId,
    projectNumber,
    region: env.ACCQUI_GCP_REGION ?? "europe-west2",
    network: env.ACCQUI_GCP_NETWORK ?? "accqui-rewards-production",
    tenantId: env.ACCQUI_IDENTITY_PLATFORM_TENANT_ID?.trim() ?? "",
    platformInstance:
      env.ACCQUI_PLATFORM_SQL_INSTANCE ?? "accqui-platform-production",
    platformDatabase:
      env.ACCQUI_PLATFORM_SQL_DATABASE ?? "accqui_platform",
    runtimeService:
      env.ACCQUI_WEB_PRODUCTION_SERVICE ?? "accqui-web-production",
    candidateService:
      env.ACCQUI_WEB_CANDIDATE_SERVICE ?? "accqui-web-production-candidate",
    phase,
    acceptanceRef: env.ACCQUI_CUTOVER_ACCEPTANCE_REF?.trim() ?? "",
    migrationSa:
      `serviceAccount:accqui-platform-migrate-prod@${projectId}.iam.gserviceaccount.com`,
    runtimeSa:
      `serviceAccount:accqui-platform-runtime-prod@${projectId}.iam.gserviceaccount.com`,
    buckets: ["recruitment", "property", "community"].map(
      (dataClass) =>
        `accqui-platform-production-${dataClass}-${projectNumber}`,
    ),
  };
}

function validateConfig(config) {
  const valid =
    /^[a-z][a-z0-9-]{3,62}$/.test(config.projectId) &&
    /^\d{6,20}$/.test(config.projectNumber) &&
    /^[a-z][a-z0-9-]{2,62}$/.test(config.region) &&
    /^[a-z][a-z0-9-]{3,62}$/.test(config.network) &&
    config.platformInstance === "accqui-platform-production" &&
    config.platformDatabase === "accqui_platform" &&
    (config.phase === "foundation" || config.phase === "activation") &&
    (config.phase !== "activation" || config.acceptanceRef.length >= 8) &&
    config.tenantId.length > 0;
  if (!valid) throw new Error("invalid_preflight_configuration");
}

function createGcloudRunner() {
  const run = (args) =>
    execFileSync("gcloud", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30_000,
    });
  return {
    json(args) {
      return JSON.parse(run(args));
    },
    text(args) {
      return run(args).trim();
    },
  };
}

async function runCheck(label, operation) {
  try {
    const value = await operation();
    return {
      label,
      status: value?.ready === false ? "drift" : "pass",
      ready: value?.ready !== false,
      value,
    };
  } catch (error) {
    const status = error?.safeStatus ?? classifyCommandFailure(error);
    return { label, status, ready: false };
  }
}

async function identityRequest(path, token, config, fetchImpl) {
  const response = await fetchImpl(
    `https://identitytoolkit.googleapis.com${path}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        "x-goog-user-project": config.projectId,
      },
      signal: AbortSignal.timeout(20_000),
    },
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("identity_request_failed");
    error.safeStatus =
      response.status === 404
        ? "missing"
        : response.status === 401
          ? "unauthenticated"
          : response.status === 403
            ? "denied"
            : response.status >= 500
              ? "unavailable"
              : "error";
    throw error;
  }
  return payload;
}

async function readIdentityAssessment(config, runner, fetchImpl) {
  const token = runner.text(["auth", "print-access-token"]);
  const base = `/v2/projects/${config.projectId}/tenants/${config.tenantId}`;
  const tenant = await identityRequest(base, token, config, fetchImpl);
  const providers = await identityRequest(
    `${base}/defaultSupportedIdpConfigs`,
    token,
    config,
    fetchImpl,
  );
  const google = (providers.defaultSupportedIdpConfigs ?? []).find((provider) =>
    provider.name?.endsWith("/google.com"),
  );
  const staging = /staging/i.test(config.tenantId);
  let cohort = null;

  if (staging) {
    const pages = [];
    let nextPageToken = "";
    do {
      const query = new URLSearchParams({ maxResults: "1000" });
      if (nextPageToken) query.set("nextPageToken", nextPageToken);
      const page = await identityRequest(
        `/v1/projects/${config.projectId}/tenants/${config.tenantId}/accounts:batchGet?${query}`,
        token,
        config,
        fetchImpl,
      );
      pages.push(page);
      nextPageToken = page.nextPageToken ?? "";
    } while (nextPageToken);
    cohort = aggregateUserCohort(pages);
  }

  return assessIdentityTenant(tenant, google, cohort, staging);
}

function serviceResult(name, service, phase) {
  const assessment = assessAuthorityEnvironment(service);
  return {
    name,
    ...assessment,
    ready:
      assessment.imageConfigured &&
      (phase === "foundation"
        ? assessment.defaultOff
        : assessment.active && assessment.writesFrozen),
  };
}

export async function runPreflight({
  env = process.env,
  runner = createGcloudRunner(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const config = makeConfig(env);
  try {
    validateConfig(config);
  } catch {
    return {
      projectId: "<invalid>",
      region: "<invalid>",
      phase: config.phase,
      ready: false,
      foundationReady: false,
      activationReady: false,
      checks: [
        { label: "configuration", status: "invalid", ready: false },
      ],
      missingResources: [],
      containsSecretValues: false,
      containsUserData: false,
    };
  }

  const members = { migration: config.migrationSa, runtime: config.runtimeSa };
  const checks = [];
  checks.push(
    await runCheck("active_gcloud_account", () => {
      const configured =
        runner.text([
        "auth",
        "list",
        "--filter=status:ACTIVE",
        "--format=value(account)",
        ]).length > 0;
      return { configured, ready: configured };
    }),
  );
  checks.push(
    await runCheck("production_platform_sql", () => {
      const instance = runner.json([
        "sql",
        "instances",
        "describe",
        config.platformInstance,
        `--project=${config.projectId}`,
        "--format=json",
      ]);
      return assessSqlInstance(instance, config);
    }),
  );
  checks.push(
    await runCheck("production_platform_database", () => {
      const database = runner.json([
        "sql",
        "databases",
        "describe",
        config.platformDatabase,
        `--instance=${config.platformInstance}`,
        `--project=${config.projectId}`,
        "--format=json",
      ]);
      const ready = database?.name === "accqui_platform";
      return { exactPlatformDatabase: ready, ready };
    }),
  );
  checks.push(
    await runCheck("production_platform_sql_iam_users", () =>
      assessSqlIamUsers(
        runner.json([
          "sql",
          "users",
          "list",
          `--instance=${config.platformInstance}`,
          `--project=${config.projectId}`,
          "--format=json",
        ]),
        [config.migrationSa, config.runtimeSa].map((member) =>
          member
            .slice("serviceAccount:".length)
            .replace(/\.gserviceaccount\.com$/, ""),
        ),
      ),
    ),
  );

  for (const [index, bucketName] of config.buckets.entries()) {
    checks.push(
      await runCheck(`production_platform_bucket_${index + 1}`, () => {
        const bucket = runner.json([
          "storage",
          "buckets",
          "describe",
          `gs://${bucketName}`,
          `--project=${config.projectId}`,
          "--format=json",
        ]);
        const policy = runner.json([
          "storage",
          "buckets",
          "get-iam-policy",
          `gs://${bucketName}`,
          "--format=json",
        ]);
        return assessBucket(bucket, policy, config, members);
      }),
    );
  }

  for (const [kind, member] of Object.entries(members)) {
    const email = member.slice("serviceAccount:".length);
    checks.push(
      await runCheck(`production_${kind}_service_account`, () => {
        const account = runner.json([
          "iam",
          "service-accounts",
          "describe",
          email,
          `--project=${config.projectId}`,
          "--format=json",
        ]);
        return { exists: account?.email === email, ready: account?.email === email };
      }),
    );
    checks.push(
      await runCheck(`production_${kind}_impersonation_policy`, () =>
        assessServiceAccountPolicy(
          runner.json([
            "iam",
            "service-accounts",
            "get-iam-policy",
            email,
            `--project=${config.projectId}`,
            "--format=json",
          ]),
        ),
      ),
    );
  }

  checks.push(
    await runCheck("production_platform_project_iam", () =>
      assessProjectIam(
        runner.json([
          "projects",
          "get-iam-policy",
          config.projectId,
          "--format=json",
        ]),
        config,
        members,
      ),
    ),
  );
  checks.push(
    await runCheck("candidate_service", () =>
      serviceResult(
        config.candidateService,
        runner.json([
          "run",
          "services",
          "describe",
          config.candidateService,
          `--region=${config.region}`,
          `--project=${config.projectId}`,
          "--format=json",
        ]),
        config.phase,
      ),
    ),
  );
  checks.push(
    await runCheck("production_service", () =>
      serviceResult(
        config.runtimeService,
        runner.json([
          "run",
          "services",
          "describe",
          config.runtimeService,
          `--region=${config.region}`,
          `--project=${config.projectId}`,
          "--format=json",
        ]),
        config.phase,
      ),
    ),
  );
  checks.push(
    await runCheck("identity_platform", () =>
      readIdentityAssessment(config, runner, fetchImpl),
    ),
  );

  const nonServiceChecksReady = checks
    .filter(
      (check) =>
        !["candidate_service", "production_service"].includes(check.label),
    )
    .every((check) => check.ready);
  const serviceChecks = checks.filter((check) =>
    ["candidate_service", "production_service"].includes(check.label),
  );
  const servicesDefaultOff = serviceChecks.every(
    (check) => check.ready && check.value?.defaultOff === true,
  );
  const servicesActivatedAndFrozen = serviceChecks.every(
    (check) =>
      check.ready &&
      check.value?.active === true &&
      check.value?.writesFrozen === true,
  );
  const foundationReady = nonServiceChecksReady && servicesDefaultOff;
  const activationReady =
    nonServiceChecksReady &&
    servicesActivatedAndFrozen &&
    config.acceptanceRef.length >= 8;
  const ready =
    config.phase === "foundation" ? foundationReady : activationReady;

  return {
    projectId: config.projectId,
    region: config.region,
    phase: config.phase,
    ready,
    foundationReady,
    activationReady,
    checks,
    missingResources: checks
      .filter((check) => check.status === "missing")
      .map((check) => check.label),
    containsSecretValues: false,
    containsUserData: false,
  };
}

async function main() {
  const result = await runPreflight();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ready) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
