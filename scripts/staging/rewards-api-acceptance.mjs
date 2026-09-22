#!/usr/bin/env node
// Rent Rewards V1 — staging API acceptance with ONE synthetic renter.
//
// Runs against a tagged, no-traffic Cloud Run revision of the staging API, so
// the live staging revision and its flags are never changed by this script.
//
// Safety:
//   - Refuses anything but the Product Staging Supabase project and a
//     *.run.app staging origin.
//   - Keys come from the authenticated Supabase CLI and stay in memory. Tokens,
//     keys, emails and passwords are never printed; the report holds only
//     pass/fail lines, HTTP statuses and state names.
//   - The synthetic identity is always removed in `finally`, whatever failed.
//   - Rent evidence is a generated PDF; the automated check decides the outcome
//     and the script only asserts that points and balance agree with it.
//
// Usage (the staging .command script sets these):
//   ACCEPT_API_ORIGIN=https://rv1---accqui-rewards-api-staging-...run.app \
//   node scripts/staging/rewards-api-acceptance.mjs

import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const PROJECT_REF = "jikothqjmoefpmqukeup"; // Accqui Product Staging (Rewards)
const SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
const API = process.env.ACCEPT_API_ORIGIN ?? "";
const REPORT = process.env.ACCEPT_REPORT_PATH ?? "rewards-api-acceptance.json";
const STATE = process.env.ACCEPT_STATE_PATH ?? "rewards-api-acceptance-state.json";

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

function keys() {
  const raw = execFileSync("supabase", ["projects", "api-keys", "--project-ref", PROJECT_REF, "-o", "json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const list = JSON.parse(raw);
  const service = list.find((k) => k.id === "service_role")?.api_key ?? list.find((k) => k.type === "secret")?.api_key;
  const publishable = list.find((k) => k.type === "publishable")?.api_key ?? list.find((k) => k.id === "anon")?.api_key;
  if (!service || !publishable) throw new Error("Supabase keys unavailable from the CLI");
  return { service, publishable };
}

// Minimal, valid single-page PDF describing a synthetic rent payment.
function syntheticPdf(label) {
  const text = `BT /F1 12 Tf 50 750 Td (Synthetic staging rent receipt ${label}) Tj 0 -20 Td (Payment completed Transaction ID: ${label}) Tj 0 -20 Td (Paid to Northside Lettings 725.50 GBP 01 Sep 2026) Tj ET`;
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
    "x-rent-amount-pence": "72550",
    "x-rent-recipient-type": "letting_agency",
    "x-rent-payer-type": "self",
    "x-rent-recipient-name": "Northside Lettings",
  };
}

const { service, publishable } = keys();
const admin = createClient(SUPABASE_URL, service, { auth: { persistSession: false, autoRefreshToken: false } });
const runId = `${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${randomBytes(3).toString("hex")}`;
const email = `accqui-staging+rv1-${runId}@example.com`;
const password = randomBytes(24).toString("base64url");
let userId;
let deletedViaApi = false;

try {
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { synthetic: "rewards-v1-acceptance" } });
  if (created.error || !created.data.user) throw new Error("synthetic user creation failed");
  userId = created.data.user.id;
  writeFileSync(STATE, JSON.stringify({ userId, runId }), { mode: 0o600 });
  record("synthetic renter created", true);

  const client = createClient(SUPABASE_URL, publishable, { auth: { persistSession: false, autoRefreshToken: false } });
  const signIn = await client.auth.signInWithPassword({ email, password });
  const token = signIn.data.session?.access_token;
  if (!token) throw new Error("synthetic sign-in failed");

  // Boundary: no token and a garbage token are refused.
  check("unauthenticated balance refused", (await fetch(`${API}/v1/points/balance`)).status === 401);
  check("forged token refused", (await call("not-a-jwt", "GET", "/v1/points/balance")).status === 401);

  const before = await call(token, "GET", "/v1/points/balance");
  check("balance readable", before.status === 200, `status ${before.status}`);
  const startPoints = Number(before.json?.available ?? 0);
  check("new renter starts at zero", startPoints === 0, `available ${startPoints}`);

  // Rent evidence: upload, exact replay, and same document under a new key.
  const pdf = syntheticPdf(runId);
  const key = randomUUID();
  const first = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: rentHeaders(key) });
  check("rent evidence accepted", first.status === 201, `status ${first.status} state ${first.json?.status ?? first.json?.code ?? "?"}`);
  const replay = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: rentHeaders(key) });
  check("same key replays the same submission", replay.status === 201 && replay.json?.id === first.json?.id);
  const changed = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: { ...rentHeaders(key), "x-rent-amount-pence": "73000" } });
  check("same key with changed details is a conflict", changed.status === 409, `status ${changed.status}`);
  const again = await call(token, "POST", "/v1/rent/evidence-submissions", { raw: pdf, headers: rentHeaders(randomUUID()) });
  const againPoints = Number(again.json?.pointsAwarded ?? 0);
  check("resubmitting the same document awards nothing", again.status === 201 && againPoints === 0, `state ${again.json?.status ?? "?"}`);

  const awarded = Number(first.json?.pointsAwarded ?? 0);
  const after = await call(token, "GET", "/v1/points/balance");
  const endPoints = Number(after.json?.available ?? 0);
  check("balance equals the server-reported award (ledger reconciles)", endPoints === startPoints + awarded, `awarded ${awarded}`);
  const list = await call(token, "GET", "/v1/rent/evidence-submissions");
  check("submission history lists the renter's own uploads", list.status === 200 && Array.isArray(list.json?.items) && list.json.items.length >= 1);

  // Discovery: catalogue read and a recent view on a published business.
  const partners = await call(token, "GET", "/v1/catalogue/partners?limit=5");
  check("catalogue readable", partners.status === 200, `status ${partners.status}`);
  const partnerId = partners.json?.items?.[0]?.id;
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

  // Account deletion: closes the account and erases evidence objects.
  const del = await call(token, "DELETE", "/v1/member/account");
  deletedViaApi = del.status === 204;
  check("account deletion returns 204", deletedViaApi, `status ${del.status} ${del.json?.code ?? ""}`);
  const retry = await call(token, "DELETE", "/v1/member/account");
  check("deletion retry is safe", [204, 401, 404].includes(retry.status), `status ${retry.status}`);
} catch (error) {
  record("acceptance run", false, error instanceof Error ? error.message : "unexpected error");
} finally {
  if (userId) {
    const removed = await admin.auth.admin.deleteUser(userId);
    const gone = await admin.auth.admin.getUserById(userId);
    check("synthetic Supabase identity removed", !removed.error && (gone.error || !gone.data?.user));
  }
  const failed = results.filter((r) => !r.ok).length;
  writeFileSync(REPORT, JSON.stringify({ runId, api: API.replace(/^https:\/\/([a-z0-9]+)---.*/, "tag:$1"), deletedViaApi, passed: results.length - failed, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
