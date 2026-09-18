import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import {
  aggregateUserCohort,
  assessAuthorityEnvironment,
  assessBucket,
  assessIdentityTenant,
  assessProjectIam,
  assessSqlIamUsers,
  assessSqlInstance,
  classifyCommandFailure,
} from "../../scripts/gcp/production-cutover-preflight.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const config = {
  projectId: "accqui-rewards-production",
  region: "europe-west2",
  network: "accqui-rewards-production",
  platformInstance: "accqui-platform-production",
  platformDatabase: "accqui_platform",
};
const members = {
  migration:
    "serviceAccount:accqui-platform-migrate-prod@accqui-rewards-production.iam.gserviceaccount.com",
  runtime:
    "serviceAccount:accqui-platform-runtime-prod@accqui-rewards-production.iam.gserviceaccount.com",
};
const condition = {
  title: "accqui-platform-production-only",
  expression:
    "resource.name == 'projects/accqui-rewards-production/instances/accqui-platform-production' && resource.service == 'sqladmin.googleapis.com'",
};

test("Cloud SQL assessment requires the isolated HA private production boundary", () => {
  const instance = {
    name: "accqui-platform-production",
    region: "europe-west2",
    state: "RUNNABLE",
    databaseVersion: "POSTGRES_17",
    settings: {
      availabilityType: "REGIONAL",
      deletionProtectionEnabled: true,
      storageAutoResize: true,
      backupConfiguration: {
        enabled: true,
        pointInTimeRecoveryEnabled: true,
        backupRetentionSettings: { retainedBackups: 14 },
      },
      ipConfiguration: {
        ipv4Enabled: false,
        privateNetwork:
          "projects/accqui-rewards-production/global/networks/accqui-rewards-production",
        sslMode: "ENCRYPTED_ONLY",
      },
      databaseFlags: [
        { name: "cloudsql.iam_authentication", value: "on" },
      ],
    },
  };

  assert.equal(assessSqlInstance(instance, config).ready, true);
  instance.settings.ipConfiguration.ipv4Enabled = true;
  assert.equal(assessSqlInstance(instance, config).ready, false);
});

test("bucket assessment requires privacy, soft delete, and bucket-scoped roles", () => {
  const bucket = {
    location: "EUROPE-WEST2",
    iamConfiguration: {
      uniformBucketLevelAccess: { enabled: true },
      publicAccessPrevention: "enforced",
    },
    softDeletePolicy: { retentionDurationSeconds: "1209600s" },
  };
  const policy = {
    bindings: [
      { role: "roles/storage.objectAdmin", members: [members.migration] },
      { role: "roles/storage.objectUser", members: [members.runtime] },
    ],
  };

  assert.equal(assessBucket(bucket, policy, config, members).ready, true);

  const gcloudStorageShape = {
    location: "EUROPE-WEST2",
    uniform_bucket_level_access: true,
    public_access_prevention: "enforced",
    soft_delete_policy: { retentionDurationSeconds: "1209600" },
  };
  assert.equal(
    assessBucket(gcloudStorageShape, policy, config, members).ready,
    true,
  );

  policy.bindings.push({ role: "roles/storage.objectViewer", members: ["allUsers"] });
  assert.equal(assessBucket(bucket, policy, config, members).ready, false);
});

test("project IAM assessment rejects broad access and requires instance conditions", () => {
  const bindings = [
    ...[members.migration, members.runtime].flatMap((member) => [
      { role: "roles/cloudsql.client", members: [member], condition },
      { role: "roles/cloudsql.instanceUser", members: [member], condition },
    ]),
    ...[
      "roles/logging.logWriter",
      "roles/monitoring.metricWriter",
      "roles/cloudtrace.agent",
    ].map((role) => ({ role, members: [members.runtime] })),
  ];

  assert.equal(assessProjectIam({ bindings }, config, members).ready, true);
  bindings.push({ role: "roles/secretmanager.secretAccessor", members: [members.runtime] });
  assert.equal(assessProjectIam({ bindings }, config, members).ready, false);
  bindings.pop();
  bindings.push({
    role: "roles/cloudsql.client",
    members: [members.runtime],
    condition: { title: "wrong", expression: "true" },
  });
  assert.equal(assessProjectIam({ bindings }, config, members).ready, false);
});

test("authority assessment defaults off and never serialises secret values", () => {
  const service = {
    spec: {
      template: {
        spec: {
          containers: [
            {
              image: "example.invalid/image@sha256:abc",
              env: [
                { name: "ACCQUI_BEARER_IDENTITY_MODE", value: "supabase" },
                {
                  name: "SUPABASE_SERVICE_ROLE_KEY",
                  value: "must-never-appear",
                },
              ],
            },
          ],
        },
      },
    },
  };
  const result = assessAuthorityEnvironment(service);

  assert.equal(result.defaultOff, true);
  assert.equal(result.active, false);
  assert.equal(JSON.stringify(result).includes("must-never-appear"), false);

  service.spec.template.spec.containers[0].env.push({
    name: "ACCQUI_PLATFORM_REPOSITORY_MODE",
    value: "cloud-sql",
  });
  assert.equal(assessAuthorityEnvironment(service).defaultOff, false);
});

test("staging Identity Platform assessment requires signup lock and exact cohort", () => {
  const tenant = {
    disableAuth: false,
    allowPasswordSignup: true,
    enableAnonymousUser: false,
    client: { permissions: { disabledUserSignup: true } },
  };
  const provider = { enabled: true, clientId: "configured-client" };
  const pages = [
    { users: Array.from({ length: 301 }, () => ({ disabled: true })) },
    { users: [{}] },
  ];
  const cohort = aggregateUserCohort(pages);

  assert.deepEqual(cohort, { total: 302, disabled: 301, active: 1 });
  assert.equal(assessIdentityTenant(tenant, provider, cohort, true).ready, true);
  assert.equal(
    assessIdentityTenant(tenant, provider, { total: 302, disabled: 300 }, true)
      .ready,
    false,
  );
  tenant.client.permissions.disabledUserSignup = false;
  assert.equal(assessIdentityTenant(tenant, provider, cohort, true).ready, false);
});

test("Cloud SQL IAM user assessment requires both production identities", () => {
  const expected = [
    "accqui-platform-migrate-prod@accqui-rewards-production.iam",
    "accqui-platform-runtime-prod@accqui-rewards-production.iam",
  ];
  const users = expected.map((name) => ({
    name,
    type: "CLOUD_IAM_SERVICE_ACCOUNT",
  }));
  assert.equal(assessSqlIamUsers(users, expected).ready, true);
  assert.equal(assessSqlIamUsers(users.slice(0, 1), expected).ready, false);
});

test("command failures are reduced to non-sensitive status classes", () => {
  assert.equal(classifyCommandFailure({ stderr: "resource was not found" }), "missing");
  assert.equal(classifyCommandFailure({ stderr: "PERMISSION_DENIED for user@example.com" }), "denied");
  assert.equal(classifyCommandFailure({ stderr: "opaque internal detail" }), "error");
});

test("production bootstrap and build keep authority switches default-off", async () => {
  const bootstrap = await readFile(
    resolve(root, "infra/gcp/bootstrap-platform-production.sh"),
    "utf8",
  );
  const cloudbuild = await readFile(
    resolve(root, "infra/gcp/cloudbuild-web.yaml"),
    "utf8",
  );
  const preflight = await readFile(
    resolve(root, "scripts/gcp/production-cutover-preflight.mjs"),
    "utf8",
  );

  assert.match(bootstrap, /I_APPROVE_PRODUCTION_FOUNDATION/);
  assert.match(bootstrap, /accqui-platform-production/);
  assert.match(bootstrap, /database_name="accqui_platform"/);
  assert.doesNotMatch(bootstrap, /roles\/(owner|editor|cloudsql\.admin).*add-iam/);
  for (const flag of [
    "ACCQUI_BEARER_IDENTITY_MODE",
    "ACCQUI_PLATFORM_REPOSITORY_MODE",
    "ACCQUI_OBJECT_STORE_MODE",
    "ACCQUI_AUTHORISATION_CONTEXT_MODE",
  ]) {
    assert.match(cloudbuild, new RegExp(`_${flag}: supabase`));
  }
  for (const mutation of [
    '"services", "enable"',
    '"add-iam-policy-binding"',
    '"instances", "create"',
    '"buckets", "create"',
    '"accounts:batchCreate"',
    '"accounts:update"',
    '"accounts:delete"',
  ]) {
    assert.equal(preflight.includes(mutation), false);
  }
});
