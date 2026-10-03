import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function fixture(name) {
  return readFile(resolve(root, "infra/gcp", name), "utf8");
}

const productionVersions = {
  _IDENTITY_KEY_VERSION: "1",
  _ACTION_KEY_VERSION: "1",
};

function runProductionContract(production, suppliedVersions = {}) {
  const step = production.match(/^  - id: assert-rewards-production-contract\n([\s\S]*?)^  - id:/m)?.[1];
  assert.ok(step, "production contract must precede the build step");
  assert.doesNotMatch(step, /secretEnv:/);
  const script = step.match(/args:\n      - -ceu\n      - \|\n([\s\S]*?)\n\n/)?.[1];
  assert.ok(script, "execute the template's actual fail-closed Bash contract");
  const defaults = production.match(/^substitutions:\n([\s\S]*?)\navailableSecrets:/m)?.[1];
  assert.ok(defaults);
  const substitutions = {
    PROJECT_ID: "accqui-rewards-production",
    ...Object.fromEntries([...defaults.matchAll(/^  (_[A-Z0-9_]+): (.*)$/gm)]
      .map(([, name, value]) => [name, value.startsWith('"') ? JSON.parse(value) : value])),
    ...suppliedVersions,
  };
  // Model Cloud Build substitution once; version input stays data in step env.
  const substitute = (value) => value.replace(/\$\$|\$\{([A-Z_][A-Z0-9_]*)\}/g, (match, name) => {
    if (match === "$$") return "$";
    assert.ok(Object.hasOwn(substitutions, name), `unknown substitution ${name}`);
    return substitutions[name] ?? "";
  });
  const env = Object.fromEntries([...step.matchAll(/^      - ([A-Z][A-Z0-9_]*)=(.*)$/gm)]
    .map(([, name, value]) => [name, substitute(value)]));
  const result = spawnSync("/bin/bash", ["-ceu", substitute(script)], {
    encoding: "utf8", timeout: 1000, env: { PATH: "/usr/bin:/bin", ...env },
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test("Careers and Rewards staging builds are isolated and default-off", async () => {
  const careers = await fixture("cloudbuild-careers-web-staging.yaml");
  const rewards = await fixture("cloudbuild-rewards-web-staging.yaml");

  assert.match(careers, /NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE=careers/);
  assert.match(careers, /https:\/\/careers-staging\.accqui\.com/);
  assert.match(careers, /accqui-web-careers-staging-supabase-url/);
  assert.match(careers, /serviceAccounts\/accqui-rw-build-staging@/);
  assert.match(careers, /_GOOGLE_CLIENT_ID: ""/);
  assert.doesNotMatch(careers, /REWARDS_SUPABASE_SERVICE_ROLE_KEY/);

  assert.match(rewards, /NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE=rewards/);
  assert.match(rewards, /https:\/\/rewards-staging\.accqui\.com/);
  assert.doesNotMatch(rewards, /SUPABASE|supabase/);
  assert.match(rewards, /serviceAccounts\/accqui-rw-build-staging@/);
  assert.match(rewards, /_GOOGLE_CLIENT_ID: ""/);
  assert.match(rewards, /_ACCQUI_BEARER_IDENTITY_MODE: identity-platform/);
  assert.match(rewards, /_ACCQUI_PLATFORM_REPOSITORY_MODE: cloud-sql/);
  assert.match(rewards, /_ACCQUI_OBJECT_STORE_MODE: gcs/);
  assert.match(rewards, /_ACCQUI_AUTHORISATION_CONTEXT_MODE: cloud-sql/);
  assert.match(rewards, /_REWARDS_FINANCIAL_WRITES_ENABLED: "false"/);
  assert.match(rewards, /_REWARDS_REDEMPTIONS_ENABLED: "false"/);
  assert.match(rewards, /_REWARDS_PARTNER_INVITATIONS_ENABLED: "false"/);
  assert.match(rewards, /_REWARDS_PARTNER_PROVISIONING_ENABLED: "false"/);

  for (const authority of [
    "_ACCQUI_BEARER_IDENTITY_MODE",
    "_ACCQUI_PLATFORM_REPOSITORY_MODE",
    "_ACCQUI_OBJECT_STORE_MODE",
    "_ACCQUI_AUTHORISATION_CONTEXT_MODE",
  ]) {
    assert.match(careers, new RegExp(`${authority}: supabase`));
  }
  for (const config of [careers, rewards]) {
    assert.doesNotMatch(config, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.doesNotMatch(config, /google-client-id\/versions\/latest/);
  }
});

test("Rewards production candidate build is isolated and every authority is off", async () => {
  const production = await fixture("cloudbuild-rewards-web-production.yaml");

  assert.match(production, /test "\$\{PROJECT_ID\}" = "accqui-rewards-production"/);
  assert.match(production, /NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE=rewards/);
  assert.match(production, /_SITE_URL: https:\/\/rewards\.accqui\.com/);
  assert.match(production, /accqui-web-rewards-production-identity-api-key/);
  assert.doesNotMatch(production, /SUPABASE|supabase/);
  assert.match(production, /serviceAccounts\/accqui-rw-build-production@/);
  assert.doesNotMatch(production, /staging/);
  assert.doesNotMatch(production, /careers/i);
  assert.doesNotMatch(production, /SERVICE_ROLE|service-role|secret-key/i);
  assert.doesNotMatch(production, /gcloud run (deploy|services)|gcloud dns|domain-mappings/i);
  assert.match(production, /_ACCQUI_BEARER_IDENTITY_MODE: identity-platform/);
  assert.match(production, /_ACCQUI_PLATFORM_REPOSITORY_MODE: cloud-sql/);
  assert.match(production, /_ACCQUI_OBJECT_STORE_MODE: gcs/);
  assert.match(production, /_ACCQUI_AUTHORISATION_CONTEXT_MODE: cloud-sql/);
  for (const flag of [
    "FINANCIAL_WRITES", "REDEMPTIONS", "RENT_EVIDENCE", "ACCOUNT_DELETION",
    "PARTNER_INVITATIONS", "PARTNER_PROVISIONING", "VISIT_CHECKIN", "RENTER_CLUB",
    "REFERRAL_ATTRIBUTION",
  ]) {
    assert.match(production, new RegExp(`_REWARDS_${flag}_ENABLED: "false"`));
    assert.match(production, new RegExp(`test "\\$\\{_REWARDS_${flag}_ENABLED\\}" = "false"`));
  }
});

test("Rewards production secrets require explicit version substitutions with fail-closed defaults", async () => {
  const production = await fixture("cloudbuild-rewards-web-production.yaml");
  assert.match(production, /_IDENTITY_KEY_VERSION: APPROVAL_REQUIRED/);
  assert.match(production, /_ACTION_KEY_VERSION: APPROVAL_REQUIRED/);
  assert.ok(production.includes("accqui-web-rewards-production-identity-api-key/versions/${_IDENTITY_KEY_VERSION}\n      env: PRODUCT_IDENTITY_PLATFORM_API_KEY"));
  assert.ok(production.includes("accqui-web-rewards-production-server-actions-key/versions/${_ACTION_KEY_VERSION}\n      env: NEXT_SERVER_ACTIONS_ENCRYPTION_KEY"));
  assert.doesNotMatch(production, /versions\/latest/);
  assert.notEqual(runProductionContract(production).status, 0);
});

for (const key of Object.keys(productionVersions)) {
  test(`Rewards production accepts numeric ${key} in the actual contract`, async () => {
    const production = await fixture("cloudbuild-rewards-web-production.yaml");
    for (const version of ["1", "2", "10", "1234567890"]) {
      assert.equal(runProductionContract(production, { ...productionVersions, [key]: version }).status, 0);
    }
  });

  test(`Rewards production refuses missing ${key} independently`, async () => {
    const production = await fixture("cloudbuild-rewards-web-production.yaml");
    const supplied = { ...productionVersions };
    delete supplied[key];
    assert.notEqual(runProductionContract(production, supplied).status, 0);
  });

  test(`Rewards production refuses mutable and invalid ${key}`, async () => {
    const production = await fixture("cloudbuild-rewards-web-production.yaml");
    for (const version of [
      undefined, "", "APPROVAL_REQUIRED", "latest", "current", "0", "01", "-1", "+1",
      "1.0", "1e2", " 1", "1 ", "1\n", "1/versions/latest", "$(printf 1)",
    ]) {
      const result = runProductionContract(production, { ...productionVersions, [key]: version });
      assert.notEqual(result.status, 0, `refuse ${key}=${JSON.stringify(version)}`);
      assert.equal(result.stdout, "");
    }
  });
}
