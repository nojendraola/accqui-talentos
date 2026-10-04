#!/usr/bin/env node
// No rent proof, funding, offer or ledger fixtures. This is dark-auth acceptance
// only, NOT proof of the enabled renter/merchant journey. Default is plan-only.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const DARK_ORIGIN = "https://renter-club-dark---accqui-rewards-api-staging-iri6v57qwq-nw.a.run.app";
const TENANT = "Accqui-Rewards-Stg-xa37s";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateTarget(origin, uid) {
  assert.equal(origin, DARK_ORIGIN, "Only the exact staging dark candidate is accepted");
  assert.match(uid, UUID, "An enumerated synthetic fixture UID is required");
}

export async function runDarkAuthSmoke({ origin, uid, identity, signIn, fetcher = fetch, record = () => {} }) {
  validateTarget(origin, uid);
  let token;
  let created = false;
  let cleanupPassed = false;
  let cleanupStatus = null;
  let identityRemoved = false;
  let failed = false;
  const checks = [];
  function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    record({ event: "club_dark_auth_check", check: name, passed: Boolean(ok) });
    if (!ok) throw new Error("Dark authentication assertion failed");
  }
  async function call(method, path, bearer) {
    return fetcher(new URL(path, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
    });
  }
  try {
    check("unsigned_balance_refused", (await call("GET", "/v1/points/balance")).status === 401);
    check("forged_identity_refused", (await call("GET", "/v1/points/balance", "invalid.synthetic.token")).status === 401);
    // Collision refusal happens before create, never replacing an account.
    check("fixture_identity_absent", !(await identity.exists(uid)));
    const email = `accqui-staging+club-dark-${uid}@example.com`;
    const password = `${randomBytes(24).toString("base64url")}aA1!`;
    // The create response may be lost after the provider commits. Absence was
    // checked above, so this exact planned UID remains a cleanup target.
    created = true;
    await identity.create({ uid, email, password, emailVerified: true, disabled: false });
    token = await signIn({ email, password, tenantId: TENANT });
    assert.equal(typeof token, "string");
    const balanceResponse = await call("GET", "/v1/points/balance", token);
    check("gcp_identity_balance_access", balanceResponse.status === 200);
    const balance = await balanceResponse.json();
    check("new_member_has_actual_zero_balance",
      balance.available === 0 && balance.pending === 0 && balance.confirmed === 0);
    for (const [name, path] of [["club_stays_off", "/v1/club/status"], ["referrals_stay_off", "/v1/referrals/me"]]) {
      const response = await call("GET", path, token);
      check(name, response.status === 503);
      check(`${name}_private_no_store`, response.headers.get("cache-control")?.includes("no-store") === true);
    }
  } catch {
    failed = true;
    record({ event: "club_dark_auth_failed" });
  } finally {
    if (created) {
      try {
        // Real erasure route closes Rewards records and deletes the Auth identity.
        // Removing only Auth would leave a live synthetic Rewards member.
        const response = await call("DELETE", "/v1/member/account", token);
        cleanupStatus = response.status;
        identityRemoved = !(await identity.exists(uid));
        cleanupPassed = cleanupStatus === 204 && identityRemoved;
      } catch { cleanupPassed = false; }
      if (!cleanupPassed) {
        // Remove sign-in authority, but never claim Rewards closure succeeded.
        await identity.remove(uid).catch(() => {});
        identityRemoved = await identity.exists(uid).then((exists) => !exists).catch(() => false);
      }
    }
    record({ event: "club_dark_auth_cleanup", identityCreated: created,
      cleanupStatus, identityRemoved, accountClosedAndIdentityRemoved: cleanupPassed });
  }
  return { passed: !failed && cleanupPassed, checks, cleanupPassed };
}

async function main() {
  if (!process.argv.includes("--execute")) {
    console.log(JSON.stringify({ event: "club_dark_auth_plan", execute: false, syntheticAccounts: 1,
      rentEvidence: false, fundingChanges: false, featureActivation: false, productionChanged: false }));
    return;
  }
  const uid = process.env.ACCQUI_CLUB_DARK_FIXTURE_UID ?? "";
  const origin = process.env.ACCQUI_CLUB_DARK_ORIGIN ?? DARK_ORIGIN;
  validateTarget(origin, uid);
  const { rewardsStagingTenantAuth, identityExists, deleteIdentityIfPresent } = await import("./rewards-identity-platform.mjs");
  const admin = rewardsStagingTenantAuth();
  const key = execFileSync("gcloud", ["secrets", "versions", "access", "latest",
    "--project=accqui-rewards-staging", "--secret=accqui-web-rewards-staging-identity-api-key"],
  { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  assert.ok(key);
  const result = await runDarkAuthSmoke({ origin, uid,
    identity: {
      create: (params) => admin.createUser(params),
      exists: (id) => identityExists(admin, id),
      remove: (id) => deleteIdentityIfPresent(admin, id),
    },
    signIn: async ({ email, password, tenantId }) => {
      const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(key)}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, tenantId, returnSecureToken: true }),
      });
      const payload = await response.json().catch(() => ({}));
      assert.ok(response.ok && typeof payload.idToken === "string", "Synthetic sign-in failed");
      return payload.idToken;
    },
    record: (value) => console.log(JSON.stringify(value)),
  });
  if (!result.passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error(JSON.stringify({ event: "club_dark_auth_aborted" })); process.exitCode = 1; });
}
