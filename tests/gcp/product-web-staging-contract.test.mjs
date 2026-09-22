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
  assert.match(rewards, /accqui-web-rewards-staging-supabase-url/);
  assert.match(rewards, /serviceAccounts\/accqui-rw-build-staging@/);
  assert.match(rewards, /_GOOGLE_CLIENT_ID: ""/);
  assert.match(rewards, /_REWARDS_FINANCIAL_WRITES_ENABLED: "false"/);
  assert.match(rewards, /_REWARDS_REDEMPTIONS_ENABLED: "false"/);
  assert.match(rewards, /_REWARDS_PARTNER_INVITATIONS_ENABLED: "false"/);
  assert.match(rewards, /_REWARDS_PARTNER_PROVISIONING_ENABLED: "false"/);

  for (const config of [careers, rewards]) {
    for (const authority of [
      "_ACCQUI_BEARER_IDENTITY_MODE",
      "_ACCQUI_PLATFORM_REPOSITORY_MODE",
      "_ACCQUI_OBJECT_STORE_MODE",
      "_ACCQUI_AUTHORISATION_CONTEXT_MODE",
    ]) {
      assert.match(config, new RegExp(`${authority}: supabase`));
    }
    assert.doesNotMatch(config, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.doesNotMatch(config, /google-client-id\/versions\/latest/);
  }
});
