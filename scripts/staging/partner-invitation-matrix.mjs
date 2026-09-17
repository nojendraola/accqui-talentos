#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const PROJECT_REF = "jikothqjmoefpmqukeup";
const SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
const API_ORIGIN = "https://accqui-rewards-api-staging-872601241637.europe-west2.run.app";
const STATE_PATH = "/tmp/accqui-partner-invitation-matrix-20260915.json";
const PARTNERS = {
  a: "1015a378-ed3c-4501-9138-858e8d4cc803",
  b: "2d31c7d2-a3de-418e-a553-8b68669cd532",
};
const TARGETS = {
  happyA: "a",
  happyB: "b",
  partial: "a",
  expired: "b",
  revoked: "a",
  suspended: "b",
  readback: "a",
  concurrent: "a",
};

function invariant(value, message) {
  if (!value) throw new Error(message);
  return value;
}

function log(label, detail = "pass") {
  console.log(`[matrix] ${label}: ${detail}`);
}

function apiKeys() {
  const raw = execFileSync("supabase", [
    "projects", "api-keys", "--project-ref", PROJECT_REF, "-o", "json",
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const keys = JSON.parse(raw);
  const service = keys.find((key) => key.id === "service_role")?.api_key
    ?? keys.find((key) => key.type === "secret")?.api_key;
  const publishable = keys.find((key) => key.type === "publishable")?.api_key
    ?? keys.find((key) => key.id === "anon")?.api_key;
  return {
    service: invariant(service, "Supabase service key is unavailable"),
    publishable: invariant(publishable, "Supabase publishable key is unavailable"),
  };
}

function clients() {
  const keys = apiKeys();
  return {
    admin: createClient(SUPABASE_URL, keys.service, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    publicClient: () => createClient(SUPABASE_URL, keys.publishable, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}

function loadState() {
  invariant(existsSync(STATE_PATH), `Matrix state missing at ${STATE_PATH}`);
  return JSON.parse(readFileSync(STATE_PATH, "utf8"));
}

function saveState(state) {
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  chmodSync(STATE_PATH, 0o600);
}

async function signIn(publicClient, user) {
  const result = await publicClient.auth.signInWithPassword({ email: user.email, password: user.password });
  invariant(!result.error && result.data.session?.access_token, `Sign-in failed for ${user.label}`);
  return result.data.session.access_token;
}

async function post(path, token, body, idempotencyKey) {
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const response = await fetch(`${API_ORIGIN}${path}`, {
    method: "POST", headers, body: JSON.stringify(body), redirect: "error",
  });
  const payload = await response.json().catch(() => null);
  return { status: response.status, payload };
}

function exactBody(state, label) {
  const fixture = state.invitations[label];
  const user = state.users[label];
  return {
    invitationId: fixture.invitationId,
    partnerId: fixture.partnerId,
    userId: user.id,
    role: "readonly",
  };
}

async function prebind(state, label, operatorToken) {
  const exact = exactBody(state, label);
  const result = await post("/v1/web/admin/partner-invitations/prebind", operatorToken, {
    ...exact,
    email: state.users[label].email,
    displayName: `STAGING Matrix ${label}`,
  }, randomUUID());
  invariant(result.status === 200 && result.payload?.status === "prebound", `${label} prebind failed (${result.status})`);
  state.invitations[label].staffId = result.payload.staffId;
  log(`${label} exact API prebind`);
}

async function revokeBoth(admin, state, label, operatorToken, reason = "Staging matrix cleanup") {
  const exact = exactBody(state, label);
  const api = await post("/v1/web/admin/partner-invitations/revoke", operatorToken, {
    ...exact, reason,
  }, randomUUID());
  invariant(api.status === 200 && api.payload?.status === "revoked", `${label} API revoke failed (${api.status})`);
  const web = await admin.rpc("revoke_rewards_partner_invitation", {
    p_invitation_id: exact.invitationId,
    p_user_id: exact.userId,
    p_partner_id: exact.partnerId,
    p_role: exact.role,
    p_authorised_by: state.users.operator.id,
    p_reason: reason,
  });
  invariant(!web.error && web.data === true, `${label} Supabase revoke failed`);
}

async function provision(admin, state, label, options = {}) {
  const user = state.users[label];
  const proposedId = options.invitationId ?? randomUUID();
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(`matrix:${token}`).digest("hex");
  const expiresAt = options.expiresAt ?? new Date(Date.now() + 7 * 86400_000).toISOString();
  const result = await admin.rpc("provision_rewards_partner_invitation", {
    p_invitation_id: proposedId,
    p_user_id: user.id,
    p_partner_id: PARTNERS[TARGETS[label]],
    p_role: "readonly",
    p_token_hash: tokenHash,
    p_authorised_by: state.users.operator.id,
    p_expires_at: expiresAt,
  });
  invariant(!result.error && result.data?.length === 1, `${label} Supabase provision failed`);
  state.invitations[label] = {
    invitationId: result.data[0].invitation_id,
    accessId: result.data[0].access_id,
    partnerId: PARTNERS[TARGETS[label]],
    tokenHash,
    provisionState: result.data[0].provision_state,
  };
  log(`${label} Supabase ${result.data[0].provision_state}`);
}

async function claim(admin, state, label, userLabel = label) {
  const claimId = randomUUID();
  const result = await admin.rpc("claim_rewards_partner_invitation", {
    p_token_hash: state.invitations[label].tokenHash,
    p_user_id: state.users[userLabel].id,
    p_claim_id: claimId,
  });
  invariant(!result.error, `${label} claim RPC failed`);
  return { rows: result.data, claimId };
}

async function complete(admin, state, label, claimId) {
  const result = await admin.rpc("complete_rewards_partner_invitation", {
    p_invitation_id: state.invitations[label].invitationId,
    p_user_id: state.users[label].id,
    p_claim_id: claimId,
  });
  invariant(!result.error && result.data === true, `${label} completion failed`);
}

async function failClaim(admin, state, label, claimId, code) {
  const result = await admin.rpc("fail_rewards_partner_invitation", {
    p_invitation_id: state.invitations[label].invitationId,
    p_user_id: state.users[label].id,
    p_claim_id: claimId,
    p_error_code: code,
  });
  invariant(!result.error && result.data === true, `${label} failure reconciliation failed`);
}

async function activate(state, label, userToken, overrides = {}) {
  const fixture = state.invitations[label];
  return post("/v1/web/partner-invitations/activate", userToken, {
    invitationId: fixture.invitationId,
    partnerId: overrides.partnerId ?? fixture.partnerId,
    role: overrides.role ?? "readonly",
  });
}

async function setup() {
  invariant(!existsSync(STATE_PATH), `Refusing to replace existing matrix state at ${STATE_PATH}`);
  const { admin } = clients();
  const runId = Date.now().toString(36);
  const state = { runId, projectRef: PROJECT_REF, apiOrigin: API_ORIGIN, users: {}, invitations: {} };
  const labels = ["operator", ...Object.keys(TARGETS)];
  try {
    for (const label of labels) {
      const email = `accqui-staging+invite-${runId}-${label.toLowerCase()}@example.com`;
      const password = `${randomBytes(24).toString("base64url")}Aa1!`;
      const created = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        user_metadata: { full_name: `STAGING Invitation ${label}` },
      });
      invariant(!created.error && created.data.user, `Could not create ${label}`);
      state.users[label] = { id: created.data.user.id, email, password, label };
    }
    const promoted = await admin.from("profiles").update({ role: "super_admin" }).eq("id", state.users.operator.id).select("id,role").single();
    invariant(!promoted.error && promoted.data?.role === "super_admin", "Could not prepare synthetic super admin");
    saveState(state);
    log("created nine confirmed synthetic Auth users");
    log("synthetic operator promoted through service role");
  } catch (error) {
    for (const user of Object.values(state.users)) await admin.auth.admin.deleteUser(user.id).catch(() => {});
    throw error;
  }
}

async function provisionPhase() {
  const { admin, publicClient } = clients();
  const state = loadState();
  const operatorToken = await signIn(publicClient(), state.users.operator);

  for (const label of Object.keys(TARGETS)) await provision(admin, state, label);
  await prebind(state, "happyA", operatorToken);
  await prebind(state, "happyB", operatorToken);
  await prebind(state, "expired", operatorToken);
  await prebind(state, "revoked", operatorToken);
  await prebind(state, "suspended", operatorToken);
  await prebind(state, "readback", operatorToken);
  await prebind(state, "concurrent", operatorToken);

  const demoted = await admin.from("profiles").update({ role: "admin" }).eq("id", state.users.operator.id).select("role").single();
  invariant(!demoted.error && demoted.data?.role === "admin", "Synthetic operator demotion failed");
  const denied = await post("/v1/web/admin/partner-invitations/prebind", operatorToken, {
    ...exactBody(state, "partial"),
    email: state.users.partial.email,
    displayName: "STAGING Matrix partial",
  }, randomUUID());
  invariant(denied.status === 403, `Removed operator role was not denied (${denied.status})`);
  log("operator role removal denied prebind");
  const restored = await admin.from("profiles").update({ role: "super_admin" }).eq("id", state.users.operator.id).select("role").single();
  invariant(!restored.error && restored.data?.role === "super_admin", "Synthetic operator restoration failed");

  const offToken = await signIn(publicClient(), state.users.happyA);
  const gated = await activate(state, "happyA", offToken);
  invariant(gated.status === 503 && gated.payload?.code === "partner_invitations_unavailable", "Acceptance-off gate failed");
  log("acceptance remained disabled during provisioning-only revision");

  const oldCreated = new Date(Date.now() - 2 * 3600_000).toISOString();
  const oldExpiry = new Date(Date.now() - 3600_000).toISOString();
  const expired = await admin.from("rewards_partner_invitations")
    .update({ created_at: oldCreated, expires_at: oldExpiry })
    .eq("id", state.invitations.expired.invitationId).select("id").single();
  invariant(!expired.error, "Could not expire synthetic invitation");
  await revokeBoth(admin, state, "revoked", operatorToken, "Staging revoked-token scenario");
  saveState(state);
  log("expired and revoked scenarios prepared");
}

async function corePhase() {
  const { admin, publicClient } = clients();
  const state = loadState();
  const operatorToken = await signIn(publicClient(), state.users.operator);
  const tokens = {};
  for (const label of Object.keys(TARGETS)) tokens[label] = await signIn(publicClient(), state.users[label]);

  const wrongUser = await claim(admin, state, "happyA", "happyB");
  invariant(wrongUser.rows.length === 0, "Wrong user claimed an invitation");
  const wrongToken = await admin.rpc("claim_rewards_partner_invitation", {
    p_token_hash: randomBytes(32).toString("hex"), p_user_id: state.users.happyA.id, p_claim_id: randomUUID(),
  });
  invariant(!wrongToken.error && wrongToken.data.length === 0, "Wrong token was accepted");
  log("wrong user and token denied");

  const firstA = await claim(admin, state, "happyA");
  invariant(firstA.rows[0]?.claim_state === "claimed", "Happy A was not claimed");
  const competingA = await claim(admin, state, "happyA");
  invariant(competingA.rows[0]?.claim_state === "busy", "Double submit did not return busy");
  const wrongRole = await activate(state, "happyA", tokens.happyA, { role: "owner" });
  const wrongPartner = await activate(state, "happyA", tokens.happyA, { partnerId: PARTNERS.b });
  invariant(wrongRole.status === 403 && wrongPartner.status === 403, "Wrong role/tenant was not denied");
  const activeA = await activate(state, "happyA", tokens.happyA);
  invariant(activeA.status === 200 && activeA.payload?.status === "active", "Happy A API activation failed");
  await complete(admin, state, "happyA", firstA.claimId);
  const replayA = await claim(admin, state, "happyA");
  invariant(replayA.rows[0]?.claim_state === "active", "Active replay did not converge");
  log("double submit, wrong role/tenant and active replay behaved correctly");

  const firstB = await claim(admin, state, "happyB");
  const activeB = await activate(state, "happyB", tokens.happyB);
  invariant(firstB.rows[0]?.claim_state === "claimed" && activeB.status === 200, "Happy B activation failed");
  await complete(admin, state, "happyB", firstB.claimId);
  log("two users activated into two exact businesses");

  const ownRead = await fetch(`${API_ORIGIN}/v1/web/partners/${PARTNERS.a}/locations`, { headers: { authorization: `Bearer ${tokens.happyA}` } });
  const crossRead = await fetch(`${API_ORIGIN}/v1/web/partners/${PARTNERS.b}/locations`, { headers: { authorization: `Bearer ${tokens.happyA}` } });
  invariant(ownRead.status === 200 && crossRead.status === 403, "Dual-authority tenant read-back failed");
  log("own read-back passed and cross-business read denied");

  const partialClaim = await claim(admin, state, "partial");
  invariant(partialClaim.rows[0]?.claim_state === "claimed", "Partial scenario claim failed");
  const partialFailure = await activate(state, "partial", tokens.partial);
  invariant(partialFailure.status === 409, `Missing Cloud SQL prebind did not fail closed (${partialFailure.status})`);
  await failClaim(admin, state, "partial", partialClaim.claimId, "rewards_conflict");
  await prebind(state, "partial", operatorToken);
  await provision(admin, state, "partial", { invitationId: state.invitations.partial.invitationId });
  const retryClaim = await claim(admin, state, "partial");
  const retryActivation = await activate(state, "partial", tokens.partial);
  invariant(retryClaim.rows[0]?.claim_state === "claimed" && retryActivation.status === 200, "Partial-write retry failed");
  await complete(admin, state, "partial", retryClaim.claimId);
  log("partial-write failure reconciled and retry completed");

  const expired = await claim(admin, state, "expired");
  const revoked = await claim(admin, state, "revoked");
  const revokedActivation = await activate(state, "revoked", tokens.revoked);
  invariant(expired.rows.length === 0 && revoked.rows.length === 0 && revokedActivation.status === 403,
    "Expired/revoked credential denial failed");
  log("expired and revoked credentials denied");

  const browser = publicClient();
  await browser.auth.signInWithPassword({ email: state.users.happyA.email, password: state.users.happyA.password });
  const hiddenTable = await browser.from("rewards_partner_invitations").select("id").limit(1);
  const hiddenRpc = await browser.rpc("claim_rewards_partner_invitation", {
    p_token_hash: state.invitations.happyA.tokenHash,
    p_user_id: state.users.happyA.id,
    p_claim_id: randomUUID(),
  });
  invariant(hiddenTable.error && hiddenRpc.error, "Browser obtained invitation credential access");
  log("browser table and RPC access denied");
  saveState(state);
}

async function suspendedPhase() {
  const { admin, publicClient } = clients();
  const state = loadState();
  const token = await signIn(publicClient(), state.users.suspended);
  const claimed = await claim(admin, state, "suspended");
  invariant(claimed.rows[0]?.claim_state === "claimed", "Suspended scenario claim failed");
  const denied = await activate(state, "suspended", token);
  invariant(denied.status === 409, `Suspended business activation was not denied (${denied.status})`);
  await failClaim(admin, state, "suspended", claimed.claimId, "rewards_conflict");
  saveState(state);
  log("suspended business denied activation");
}

async function restorePhase() {
  const { admin, publicClient } = clients();
  const state = loadState();
  const operatorToken = await signIn(publicClient(), state.users.operator);
  const suspendedToken = await signIn(publicClient(), state.users.suspended);
  await provision(admin, state, "suspended", { invitationId: state.invitations.suspended.invitationId });
  const resumedClaim = await claim(admin, state, "suspended");
  const resumed = await activate(state, "suspended", suspendedToken);
  invariant(resumedClaim.rows[0]?.claim_state === "claimed" && resumed.status === 200, "Restored business retry failed");
  await complete(admin, state, "suspended", resumedClaim.claimId);
  log("restored business activation retry passed");

  const readbackToken = await signIn(publicClient(), state.users.readback);
  const readbackClaim = await claim(admin, state, "readback");
  const readbackActivation = await activate(state, "readback", readbackToken);
  invariant(readbackClaim.rows[0]?.claim_state === "claimed" && readbackActivation.status === 200, "Read-back fixture activation failed");
  await complete(admin, state, "readback", readbackClaim.claimId);
  const suspendedWeb = await admin.from("rewards_partner_access").update({ status: "suspended" })
    .eq("id", state.invitations.readback.accessId).select("id").single();
  invariant(!suspendedWeb.error, "Could not simulate web-authority read-back loss");
  const deniedReadback = await fetch(`${API_ORIGIN}/v1/web/partners/${PARTNERS.a}/locations`, {
    headers: { authorization: `Bearer ${readbackToken}` },
  });
  invariant(deniedReadback.status === 403, "Authority read-back failure did not deny access");
  log("post-activation web-authority read-back loss denied access");

  const concurrentToken = await signIn(publicClient(), state.users.concurrent);
  const concurrentClaim = await claim(admin, state, "concurrent");
  invariant(concurrentClaim.rows[0]?.claim_state === "claimed", "Concurrent fixture claim failed");
  const exact = exactBody(state, "concurrent");
  const [activation, revocation] = await Promise.all([
    activate(state, "concurrent", concurrentToken),
    post("/v1/web/admin/partner-invitations/revoke", operatorToken, {
      ...exact, reason: "Staging concurrent activation and revocation",
    }, randomUUID()),
  ]);
  invariant([200, 409].includes(activation.status) && revocation.status === 200, "Concurrent accept/revoke did not converge");
  const webRevoke = await admin.rpc("revoke_rewards_partner_invitation", {
    p_invitation_id: exact.invitationId, p_user_id: exact.userId,
    p_partner_id: exact.partnerId, p_role: exact.role,
    p_authorised_by: state.users.operator.id,
    p_reason: "Staging concurrent activation and revocation",
  });
  invariant(!webRevoke.error && webRevoke.data === true, "Concurrent Supabase revocation failed");
  const finalRead = await fetch(`${API_ORIGIN}/v1/web/partners/${PARTNERS.a}/locations`, {
    headers: { authorization: `Bearer ${concurrentToken}` },
  });
  invariant(finalRead.status === 403, "Concurrent race left access active");
  log("concurrent accept/revoke converged to revoked");

  const ids = Object.values(state.invitations).map((item) => item.invitationId);
  const audits = await admin.from("audit_logs").select("action,after,context").in("entity_id", ids);
  invariant(!audits.error && audits.data.length > 0, "Supabase invitation audit evidence missing");
  const auditText = JSON.stringify(audits.data).toLowerCase();
  invariant(!auditText.includes("token_hash") && !auditText.includes("bearer") && !auditText.includes("access_token"),
    "Credential material appeared in audit payloads");
  log("audit evidence present without credential fields");
  saveState(state);
}

async function cleanup() {
  const { admin, publicClient } = clients();
  const state = loadState();
  const operatorToken = await signIn(publicClient(), state.users.operator);
  const errors = [];
  for (const label of Object.keys(state.invitations)) {
    try { await revokeBoth(admin, state, label, operatorToken); }
    catch (error) { errors.push(`${label}: ${error.message}`); }
  }
  for (const user of Object.values(state.users)) {
    try {
      const sessionClient = publicClient();
      const token = await signIn(sessionClient, user);
      await admin.auth.admin.signOut(token, "global");
      const deleted = await admin.auth.admin.deleteUser(user.id);
      if (deleted.error) throw deleted.error;
    } catch (error) { errors.push(`${user.label} user cleanup: ${error.message}`); }
  }
  if (errors.length) throw new Error(`Cleanup incomplete: ${errors.join("; ")}`);
  const residues = await Promise.all([
    admin.from("rewards_partner_invitations").select("id", { count: "exact", head: true })
      .in("id", Object.values(state.invitations).map((item) => item.invitationId)),
    admin.from("profiles").select("id", { count: "exact", head: true })
      .in("id", Object.values(state.users).map((user) => user.id)),
  ]);
  invariant(residues.every((item) => !item.error && item.count === 0), "Supabase residue remains");
  unlinkSync(STATE_PATH);
  log("sessions revoked, synthetic users deleted and Supabase residue zero");
}

const phase = process.argv[2];
const phases = { setup, provision: provisionPhase, core: corePhase, suspended: suspendedPhase, restore: restorePhase, cleanup };
invariant(phases[phase], `Use one of: ${Object.keys(phases).join(", ")}`);
await phases[phase]();
