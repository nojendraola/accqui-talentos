import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CLUB_ISOLATED_WEB_ORIGIN, verifyClubIsolatedWebBuild } from "../../scripts/gcp/verify-club-isolated-web-build.mjs";

const valid = {
  PROJECT_ID: "accqui-rewards-staging", SOURCE_REVISION: "a".repeat(40),
  SITE_URL: "https://accqui-club-web-e2e-20261001-872601241637.europe-west2.run.app",
  PRODUCT_SURFACE: "rewards", IDENTITY_MODE: "identity-platform", AUTH_TENANT: "Accqui-Club-E2E-mcr54",
  IDENTITY_KEY_VERSION: "1", ACTION_KEY_VERSION: "2", GOOGLE_CLIENT_ID: "123-fixture.apps.googleusercontent.com",
  ...Object.fromEntries(["FINANCIAL_WRITES", "REDEMPTIONS", "RENT_EVIDENCE", "ACCOUNT_DELETION",
    "PARTNER_INVITATIONS", "PARTNER_PROVISIONING", "RENTER_CLUB", "REFERRAL_ATTRIBUTION", "VISIT_CHECKIN"]
    .map((name) => [`REWARDS_${name}_ENABLED`, "false"])),
};

test("isolated candidate contract accepts exact synthetic scope without deployment", () => {
  assert.equal(CLUB_ISOLATED_WEB_ORIGIN, valid.SITE_URL);
  assert.deepEqual(verifyClubIsolatedWebBuild(valid), {
    sourceRevision: valid.SOURCE_REVISION, siteOrigin: valid.SITE_URL, tenant: valid.AUTH_TENANT,
  });
});

for (const key of Object.keys(valid)) {
  test(`missing ${key} fails closed`, () => {
    assert.throws(() => verifyClubIsolatedWebBuild({ ...valid, [key]: undefined }), /^Error: Isolated Rewards web build contract refused\.$/);
  });
}
for (const [key, value] of [
  ["PROJECT_ID", "accqui-rewards-production"], ["PRODUCT_SURFACE", "careers"],
  ["AUTH_TENANT", "another-tenant"], ["SOURCE_REVISION", "main"],
  ["SOURCE_REVISION", "A".repeat(40)], ["IDENTITY_KEY_VERSION", "latest"],
  ["SOURCE_REVISION", `${valid.SOURCE_REVISION}\n`], ["IDENTITY_KEY_VERSION", "1\n"],
  ["ACTION_KEY_VERSION", "2\n"], ["IDENTITY_KEY_VERSION", 1],
  ["GOOGLE_CLIENT_ID", `${valid.GOOGLE_CLIENT_ID}\n`],
  ["ACTION_KEY_VERSION", "0"], ["IDENTITY_KEY_VERSION", "01"],
  ["SITE_URL", "https://rewards-staging.accqui.com"], ["SITE_URL", "https://rewards.accqui.com"],
  ["SITE_URL", `${valid.SITE_URL}:8443`],
  ["SITE_URL", valid.SITE_URL.replace("872601241637", "123456789012")],
  ["SITE_URL", "https://accqui-club-web-e2e-20261001-arbitrary-nw.a.run.app"],
  ["SITE_URL", `${valid.SITE_URL}/path`], ["SITE_URL", `${valid.SITE_URL}?q=1`],
  ["SITE_URL", `${valid.SITE_URL}#fragment`], ["SITE_URL", valid.SITE_URL.replace("https:", "http:")],
  ["SITE_URL", valid.SITE_URL.replace("https://", "https://user:password@")],
  ["SITE_URL", `${valid.SITE_URL}.example.test`], ["GOOGLE_CLIENT_ID", "APPROVAL_REQUIRED"],
]) {
  test(`unsafe ${key} is refused without including its value in the error`, () => {
    assert.throws(() => verifyClubIsolatedWebBuild({ ...valid, [key]: value }), /^Error: Isolated Rewards web build contract refused\.$/);
  });
}

for (const key of Object.keys(valid).filter((key) => key.startsWith("REWARDS_"))) {
  test(`enabled ${key} fails closed`, () => {
    assert.throws(() => verifyClubIsolatedWebBuild({ ...valid, [key]: "true" }));
  });
}

test("pipeline pins isolated secret names/versions and has no deployment or shared build changes", () => {
  const config = readFileSync(new URL("../../infra/gcp/cloudbuild-club-isolated-web.yaml", import.meta.url), "utf8");
  assert.match(config, /verify-club-isolated-web-build\.mjs/);
  assert.match(config, /accqui-club-web-e2e-identity-api-key\/versions\/\$\{_IDENTITY_KEY_VERSION\}/);
  assert.match(config, /accqui-club-web-e2e-server-actions-key\/versions\/\$\{_ACTION_KEY_VERSION\}/);
  assert.match(config, /org\.opencontainers\.image\.revision=\$\{_SOURCE_REVISION\}/);
  assert.doesNotMatch(config, /versions\/latest|gcloud run|gcloud dns|SUPABASE|supabase|allUsers/);
  assert.match(config, /serviceAccounts\/accqui-rw-build-staging@/);
  assert.equal((config.match(/APPROVAL_REQUIRED/g) ?? []).length, 5);
});
