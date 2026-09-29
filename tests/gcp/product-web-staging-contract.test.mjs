import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function fixture(name) {
  return readFile(resolve(root, "infra/gcp", name), "utf8");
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
    "PARTNER_INVITATIONS", "PARTNER_PROVISIONING", "VISIT_CHECKIN",
  ]) {
    assert.match(production, new RegExp(`_REWARDS_${flag}_ENABLED: "false"`));
    assert.match(production, new RegExp(`test "\\$\\{_REWARDS_${flag}_ENABLED\\}" = "false"`));
  }
});
