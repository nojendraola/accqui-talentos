#!/usr/bin/env node
// Rent Rewards V1 — staging API acceptance with TWO isolated synthetic renters.
//
// Runs against a tagged, no-traffic Cloud Run revision of the staging API, so
// the live staging revision and its flags are never changed by this script.
//
// Safety:
//   - Refuses anything but the Rewards staging Identity Platform tenant and a
//     *.run.app staging origin.
//   - The browser API key comes from staging Secret Manager and stays in memory.
//     Tokens, keys, emails and passwords are never printed; the report holds only
//     pass/fail lines, HTTP statuses and state names.
//   - The synthetic identity is always removed in `finally`, whatever failed.
//   - Rent evidence is a generated PDF; the automated check decides the outcome.
//     A verified award must be confirmed and spendable immediately. The launch
//     policy awards floor(verified GBP * 1 point) up to 1,500 points per month.
//
// Usage (the staging .command script sets these):
//   ACCEPT_API_ORIGIN=https://rv1---accqui-rewards-api-staging-...run.app \
//   node scripts/staging/rewards-api-acceptance.mjs

import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const PROJECT_ID = "accqui-rewards-staging";
const TENANT_ID = "Accqui-Rewards-Stg-xa37s";
const IDENTITY_API_KEY_SECRET = "accqui-web-rewards-staging-identity-api-key";
const API = process.env.ACCEPT_API_ORIGIN ?? "";
const REPORT = process.env.ACCEPT_REPORT_PATH ?? "rewards-api-acceptance.json";
const STATE = process.env.ACCEPT_STATE_PATH ?? "rewards-api-acceptance-state.json";
const RENT_AMOUNT_PENCE = 72_550;
const POINTS_PER_POUND = 1;
const MONTHLY_POINTS_CAP = 1_500;
const EXPECTED_RENT_AWARD = Math.min(MONTHLY_POINTS_CAP, Math.floor((RENT_AMOUNT_PENCE / 100) * POINTS_PER_POUND));

if (!/^https:\/\/[a-z0-9-]+---accqui-rewards-api-staging-[a-z0-9-]+\.europe-west2\.run\.app$/.test(API)
  && !/^https:\/\/[a-z0-9-]+---accqui-rewards-api-staging-[a-z0-9]+-nw\.a\.run\.app$/.test(API)) {
  console.error("ABORT: ACCEPT_API_ORIGIN must be a tagged staging API revision URL.");
  process.exit(2);
}

const results = [];
function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}
function check(name, condition, detail = "") { record(name, Boolean(condition), detail); return Boolean(condition); }

function identityApiKey() {
  const configured = process.env.ACCEPT_IDENTITY_PLATFORM_API_KEY?.trim();
  if (configured) return configured;
  const key = execFileSync("gcloud", [
    "secrets", "versions", "access", "latest",
    `--project=${PROJECT_ID}`,
    `--secret=${IDENTITY_API_KEY_SECRET}`,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  if (!key) throw new Error("Identity Platform browser key is unavailable");
  return key;
}

function tenantAuth() {
  const app = getApps().find((candidate) => candidate.name === "rewards-acceptance")
    ?? initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID }, "rewards-acceptance");
  return getAuth(app).tenantManager().authForTenant(TENANT_ID);
}

async function signInWithPassword(apiKey, email, password) {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password, tenantId: TENANT_ID, returnSecureToken: true }),
    },
  );
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.idToken !== "string") {
    throw new Error("synthetic Identity Platform sign-in failed");
  }
  return body.idToken;
}

// Minimal, valid single-page PDF describing a synthetic rent payment.
function syntheticPdf(label, transactionReference = label) {
  const text = `BT /F1 12 Tf 50 750 Td (Synthetic staging rent receipt ${label}) Tj 0 -20 Td (Payment completed Transaction ID: ${transactionReference}) Tj 0 -20 Td (Paid to Northside Lettings 725.50 GBP 01/09/2026) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

async function call(token, method, path, { body, headers = {}, raw } = {}) {
  const init = { method, headers: { authorization: `Bearer ${token}`, ...headers } };
  if (raw) init.body = raw;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers["content-type"] = "application/json"; }
  const response = await fetch(`${API}${path}`, init);
  const text = await response.text();
  let json; try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: response.status, json };
}

function rentHeaders(key) {
  return {
    "content-type": "application/pdf",
    "idempotency-key": key,
    "x-rent-tenancy-month": "2026-09",
    "x-rent-payment-date": "2026-09-01",
    "x-rent-amount-pence": String(RENT_AMOUNT_PENCE),
    "x-rent-recipient-type": "letting_agency",
    "x-rent-payer-type": "self",
    "x-rent-recipient-name": "Northside Lettings",
  };
}

const apiKey = identityApiKey();
const admin = tenantAuth();
const runId = `${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${randomBytes(3).toString("hex")}`;
const email = `accqui-staging+rv1-${runId}@example.com`;
const password = randomBytes(24).toString("base64url");
let userId;
let secondUserId;
let deletedViaApi = false;

try {
  userId = randomUUID();
  await admin.createUser({ uid: userId, email, password, emailVerified: true, disabled: false });
  writeFileSync(STATE, JSON.stringify({ userId, runId }), { mode: 0o600 });
  record("synthetic renter created", true);

  const token = await signInWithPassword(apiKey, email, password);

  // Boundary: no token and a garbage token are refused.
  check("unauthenticated balance refused", (await fetch(`${API}/v1/points/balance`)).status === 401);
  check("forged token refused", (await call("not-a-jwt", "GET", "/v1/points/balance")).status === 401);

  const before = await call(token, "GET", "/v1/points/balance");
  check("balance readable", before.status === 200, `status ${before.status}`);
  const startAvailable = Number(before.json?.available ?? 0);
  const startPending = Number(before.json?.pending ?? 0);
  const startConfirmed = Number(before.json?.confirmed ?? 0);
  check(
    "new renter starts with an empty ledger balance",
    startAvailable === 0 && startPending === 0 && startConfirmed === 0,
    `available ${startAvailable} pending ${startPending} confirmed ${startConfirmed}`,
  );

  // Rent evidence: upload, exact replay, and same document under a new key.
  const pdf = syntheticPdf(runId);
  const key = randomUUID();
  const first = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: rentHeaders(key) });
  const awarded = Number(first.json?.pointsAwarded ?? 0);
  check(
    "verified rent award follows the launch rate and monthly cap",
    first.status === 201
      && first.json?.status === "verified"
      && first.json?.decisionCode === "automatic_checks_passed"
      && awarded === EXPECTED_RENT_AWARD,
    `status ${first.status} state ${first.json?.status ?? first.json?.code ?? "?"} decision ${first.json?.decisionCode ?? "?"} awarded ${awarded}`,
  );
  const replay = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: rentHeaders(key) });
  check(
    "same key replays the same confirmed submission",
    replay.status === 201
      && replay.json?.id === first.json?.id
      && replay.json?.decisionCode === "automatic_checks_passed"
      && Number(replay.json?.pointsAwarded ?? 0) === awarded,
  );
  const changed = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: { ...rentHeaders(key), "x-rent-amount-pence": "73000" } });
  check("same key with changed details is a conflict", changed.status === 409, `status ${changed.status}`);
  const again = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: rentHeaders(randomUUID()) });
  const againPoints = Number(again.json?.pointsAwarded ?? 0);
  check(
    "resubmitting the same document returns the original confirmed award",
    again.status === 201
      && again.json?.id === first.json?.id
      && again.json?.decisionCode === "automatic_checks_passed"
      && againPoints === awarded,
    `state ${again.json?.status ?? "?"} decision ${again.json?.decisionCode ?? "?"}`,
  );

  const after = await call(token, "GET", "/v1/points/balance");
  const endAvailable = Number(after.json?.available ?? 0);
  const endPending = Number(after.json?.pending ?? 0);
  const endConfirmed = Number(after.json?.confirmed ?? 0);
  check(
    "confirmed award and available balance reconcile",
    after.status === 200
      && endPending === startPending
      && endConfirmed === startConfirmed + awarded
      && endAvailable === startAvailable + awarded,
    `awarded ${awarded} available ${endAvailable} pending ${endPending} confirmed ${endConfirmed}`,
  );
  check(
    "verified award is immediately spendable",
    awarded > 0 && endAvailable === awarded && endPending === 0 && endConfirmed === awarded,
    `available ${endAvailable} pending ${endPending} confirmed ${endConfirmed}`,
  );

  const activity = await call(token, "GET", "/v1/points/activity");
  const rentEntries = Array.isArray(activity.json?.items)
    ? activity.json.items.filter((item) => item?.eventType === "rent_evidence_earn")
    : [];
  check(
    "one confirmed rent ledger entry matches the spendable award",
    activity.status === 200
      && rentEntries.length === 1
      && rentEntries[0]?.state === "confirmed"
      && Number(rentEntries[0]?.deltaPoints ?? 0) === awarded,
    `entries ${rentEntries.length} state ${rentEntries[0]?.state ?? "?"}`,
  );
  check(
    "acceptance creates no new pending rent points",
    rentEntries.every((entry) => entry?.state !== "pending"),
  );

  // A member token cannot invoke the OIDC-only legacy settlement worker. New
  // awards stay confirmed and spendable without using that worker.
  const settle = await call(token, "POST", "/v1/internal/rent-evidence/settle", { body: { limit: 100 } });
  check("member cannot invoke legacy pending-award settlement", [401, 403].includes(settle.status), `status ${settle.status}`);
  const afterSettleAttempt = await call(token, "GET", "/v1/points/balance");
  check(
    "settlement refusal does not change the confirmed award",
    afterSettleAttempt.status === 200
      && Number(afterSettleAttempt.json?.available ?? -1) === awarded
      && Number(afterSettleAttempt.json?.pending ?? -1) === 0
      && Number(afterSettleAttempt.json?.confirmed ?? -1) === awarded,
  );

  // A different document and account that claim the same transaction must not
  // earn again. This exercises the global privacy-safe transaction fingerprint,
  // not merely the per-document hash or the first account's idempotency key.
  const secondEmail = `accqui-staging+rv1-cross-${runId}@example.com`;
  const secondPassword = randomBytes(24).toString("base64url");
  secondUserId = randomUUID();
  await admin.createUser({
    uid: secondUserId,
    email: secondEmail,
    password: secondPassword,
    emailVerified: true,
    disabled: false,
  });
  writeFileSync(STATE, JSON.stringify({ userId, secondUserId, runId }), { mode: 0o600 });
  record("second synthetic renter created", true);
  const secondToken = await signInWithPassword(apiKey, secondEmail, secondPassword);

  const crossAccount = await call(secondToken, "POST", "/v1/rent/evidence-submissions", {
    raw: syntheticPdf(`${runId}-copy`, runId),
    headers: rentHeaders(randomUUID()),
  });
  check(
    "same transaction is rejected across accounts",
    crossAccount.status === 201
      && crossAccount.json?.status === "not_eligible"
      && crossAccount.json?.decisionCode === "transaction_already_rewarded"
      && Number(crossAccount.json?.pointsAwarded ?? 0) === 0,
    `status ${crossAccount.status} state ${crossAccount.json?.status ?? "?"} decision ${crossAccount.json?.decisionCode ?? "?"}`,
  );
  const secondBalance = await call(secondToken, "GET", "/v1/points/balance");
  check(
    "cross-account replay creates no balance",
    secondBalance.status === 200
      && Number(secondBalance.json?.available ?? -1) === 0
      && Number(secondBalance.json?.pending ?? -1) === 0
      && Number(secondBalance.json?.confirmed ?? -1) === 0,
  );

  const list = await call(token, "GET", "/v1/rent/evidence-submissions");
  const secondList = await call(secondToken, "GET", "/v1/rent/evidence-submissions");
  const firstItems = Array.isArray(list.json?.items) ? list.json.items : [];
  const secondItems = Array.isArray(secondList.json?.items) ? secondList.json.items : [];
  check("submission history lists the renter's own uploads", list.status === 200 && firstItems.some((item) => item?.id === first.json?.id));
  check(
    "submission histories remain isolated across renters",
    secondList.status === 200
      && secondItems.some((item) => item?.id === crossAccount.json?.id)
      && !firstItems.some((item) => item?.id === crossAccount.json?.id)
      && !secondItems.some((item) => item?.id === first.json?.id),
  );

  // Discovery: catalogue read and a recent view on a published business.
  const partners = await call(token, "GET", "/v1/catalogue/partners?limit=5");
  check("catalogue readable", partners.status === 200, `status ${partners.status}`);
  const partnerId = partners.json?.items?.[0]?.id;
  const offers = await call(token, "GET", "/v1/catalogue/offers?limit=5");
  check("offer catalogue readable", offers.status === 200, `status ${offers.status}`);
  const offerId = offers.json?.items?.[0]?.id;
  if (offerId) {
    const quote = await call(token, "GET", `/v1/offers/${offerId}/quote`);
    check(
      "confirmed rent points are available to an offer quote",
      quote.status === 200
        && Number(quote.json?.availablePoints ?? -1) === awarded,
      `status ${quote.status} available ${quote.json?.availablePoints ?? "?"} canAfford ${quote.json?.canAfford ?? "?"}`,
    );
  } else {
    check("confirmed rent points remain spendable without a published offer", endAvailable === awarded, `no published offer; canonical available balance is ${endAvailable}`);
  }
  if (partnerId) {
    const view = await call(token, "PUT", `/v1/catalogue/recent-views/${partnerId}`, { body: {}, headers: { "idempotency-key": randomUUID() } });
    check("recent view recorded", view.status >= 200 && view.status < 300, `status ${view.status}`);
  } else {
    record("recent view recorded", true, "skipped — no published business in staging");
  }

  // Renter must not reach business or admin surfaces.
  const adminRefusal = await call(token, "GET", "/v1/web/admin/ops/audit");
  check(
    "renter cannot use the admin bridge",
    [401, 403, 404, 503].includes(adminRefusal.status),
    `status ${adminRefusal.status} ${adminRefusal.json?.code ?? ""}`,
  );
  if (partnerId) check("renter cannot read business analytics", [401, 403, 404].includes((await call(token, "GET", `/v1/web/partners/${partnerId}/analytics`)).status));

  // Account deletion: closes both accounts and erases both evidence objects.
  const secondDel = await call(secondToken, "DELETE", "/v1/member/account");
  check("cross-account fixture deletion returns 204", secondDel.status === 204, `status ${secondDel.status} ${secondDel.json?.code ?? ""}`);
  const del = await call(token, "DELETE", "/v1/member/account");
  deletedViaApi = del.status === 204 && secondDel.status === 204;
  check("account deletion returns 204", deletedViaApi, `status ${del.status} ${del.json?.code ?? ""}`);
  const retry = await call(token, "DELETE", "/v1/member/account");
  check("deletion retry is safe", [204, 401, 404].includes(retry.status), `status ${retry.status}`);
} catch (error) {
  record("acceptance run", false, error instanceof Error ? error.message : "unexpected error");
} finally {
  for (const [label, id] of [["synthetic Identity Platform account removed", userId], ["second synthetic Identity Platform account removed", secondUserId]]) {
    if (!id) continue;
    let removed = true;
    try {
      await admin.deleteUser(id);
      await admin.getUser(id);
      removed = false;
    } catch (error) {
      removed = error?.code === "auth/user-not-found";
    }
    check(label, removed);
  }
  const failed = results.filter((r) => !r.ok).length;
  writeFileSync(REPORT, JSON.stringify({ runId, api: API.replace(/^https:\/\/([a-z0-9]+)---.*/, "tag:$1"), deletedViaApi, passed: results.length - failed, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
