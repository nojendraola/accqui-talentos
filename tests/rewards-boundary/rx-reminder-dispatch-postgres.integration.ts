// Reuse all accepted 001–005 bootstrap/coexistence/claim tests unchanged, then
// exercise 006 in that same disposable server. No duplicate platform fixture.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import type { Client, Pool, PoolClient } from "pg";

await import(new URL("./rewards-return-reminders-postgres.integration.ts", import.meta.url).href);
const enabled = process.env.RETURN_REMINDERS_LOCAL_POSTGRES === "1";
const migrationRole = "accqui-platform-migrate-stg@accqui-rewards-production.iam";
const runtimeRoles = ["accqui-platform-runtime-stg@accqui-rewards-production.iam", "accqui-platform-runtime-prod@accqui-rewards-production.iam"];
const config = (user: string) => ({ host: "127.0.0.1", port: Number(process.env.RETURN_REMINDERS_LOCAL_POSTGRES_PORT), database: "accqui_platform", user,
  connectionTimeoutMillis: 3000, options: "-c statement_timeout=15000 -c lock_timeout=10000" });
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const code = (value: string) => (error: unknown) => (error as { code?: string }).code === value;
const source = async (name: string) => (await readFile(new URL(`../../infra/gcp/sql/messaging/${name}`, import.meta.url), "utf8"))
  .replace(/^\\set ON_ERROR_STOP on\s*/u, "");

describe("006 dispatch binding and uncertain recovery: actual disposable PG17, synthetic identities only", { skip: !enabled, concurrency: false }, () => {
  let migrator: Client, admin: Client, runtime: Pool;
  type Db = Client | Pool | PoolClient;
  before(async () => {
    const pg = createRequire(import.meta.url)("pg") as typeof import("pg");
    migrator = new pg.Client(config(migrationRole)); await migrator.connect();
    admin = new pg.Client(config("postgres")); await admin.connect();
    runtime = new pg.Pool({ ...config(runtimeRoles[0]), max: 10 });
  });
  after(async () => { for (const db of [runtime, migrator, admin]) await db?.end(); });
  const now = async () => (await migrator.query("SELECT clock_timestamp() AS now")).rows[0].now as Date;
  const f = async () => {
    const clock = await now(), member = randomUUID(), key = hash(randomUUID()), email = `dispatch-${randomUUID()}@example.test`;
    return { key, member, email, fingerprint: hash(randomUUID()), expires: new Date(clock.getTime() + 3_600_000).toISOString(),
      selection: { recipient: { memberId: member, uid: "synthetic-exact-uid" }, campaignId: randomUUID(), campaignVersion: "c".repeat(64),
        source: { kind: "saved_offer", id: randomUUID(), version: "a".repeat(64) }, slot: 0 },
      vars: { draft: { subject: "Synthetic", heading: "Synthetic", message: "Synthetic" }, returnReminderKey: key } };
  };
  type F = Awaited<ReturnType<typeof f>>;
  const claim = async (input: F) => (await runtime.query("SELECT accqui_runtime.messaging_return_reminder_claim($1,$2,$3,$4,$5,$6) AS result",
    [input.key, input.fingerprint, input.member, hash(input.email), input.expires, JSON.stringify({ minContactGapMillis: 0, memberWindowMillis: 60000,
      maxPerMember: 10, contactWindowMillis: 60000, maxPerContact: 10 })])).rows[0].result;
  const enqueue = async (input: F, token: string, db: Db = runtime, selection: unknown = input.selection) => (await db.query(
    "SELECT accqui_runtime.messaging_return_reminder_enqueue($1::text,$2::uuid,$3::jsonb,$4::timestamptz,$5::jsonb) AS result",
    [input.key, token, JSON.stringify({ templateKey: "rewards-promotion-v1", createdBy: null,
      recipients: [{ to: input.email, entityType: "rewards_member", entityId: input.member, vars: input.vars }] }), (await now()).toISOString(), JSON.stringify(selection)])).rows[0].result;
  const queued = async (input: F) => {
    const claimed = await claim(input); assert.equal(claimed.status, "claimed");
    const result = await enqueue(input, claimed.token); assert.equal(result.status, "queued");
    return (await migrator.query("SELECT id,batch_id,vars FROM public.email_outbox WHERE batch_id=$1", [result.batchId])).rows[0];
  };
  const inspect = async (input: F, id: string, vars: unknown = input.vars) => (await runtime.query(
    "SELECT accqui_runtime.messaging_return_reminder_dispatch_context($1,$2,$3,$4) AS result", [id, input.member, input.email, JSON.stringify(vars)])).rows[0].result;
  const claimDue = async (db: Db = runtime, stuck = new Date(0).toISOString()) => (await db.query(
    "SELECT * FROM accqui_runtime.messaging_claim_due($1,$2,100)", [(await now()).toISOString(), stuck])).rows.filter(row => row.id);
  const state = async (id: string) => (await migrator.query("SELECT status,error,next_attempt_at FROM public.email_outbox WHERE id=$1", [id])).rows[0];

  it("rolls back 006, rejects the wrong actor, and preserves existing functions/ACLs", async () => {
    const shared = async () => (await migrator.query("SELECT oid::text,pg_get_functiondef(oid) AS definition,proacl::text FROM pg_proc WHERE pronamespace='accqui_runtime'::regnamespace ORDER BY oid")).rows;
    const baseline = await shared(), sql = await source("006_return_reminder_dispatch.sql");
    await migrator.query(sql.replace(/COMMIT;\s*$/, "ROLLBACK;")); assert.deepEqual(await shared(), baseline);
    assert.equal((await migrator.query("SELECT count(*)::int AS count FROM information_schema.columns WHERE table_schema='accqui_runtime' AND table_name='return_reminder_claims' AND column_name='dispatch_selection'")).rows[0].count, 0);
    await assert.rejects(admin.query(sql), code("42501")); await admin.query("ROLLBACK");
    await migrator.query(sql);
    const after = await shared(); assert.deepEqual(after.slice(0, baseline.length), baseline);
    await migrator.query(await source("002_messaging_acceptance.sql"));
    await assert.rejects(migrator.query(sql), code("42701")); await migrator.query("ROLLBACK");
  });
  it("grants only exact execute functions, retaining forced RLS and no direct access", async () => {
    for (const role of runtimeRoles) {
      for (const signature of ["accqui_runtime.messaging_return_reminder_enqueue(text,uuid,jsonb,timestamptz,jsonb)",
        "accqui_runtime.messaging_return_reminder_dispatch_context(text,uuid,text,jsonb)"]) {
        assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed", [role, signature])).rows[0].allowed, true);
      }
      assert.equal((await admin.query("SELECT has_table_privilege($1,'accqui_runtime.return_reminder_claims','SELECT') AS allowed", [role])).rows[0].allowed, false);
      assert.equal((await admin.query("SELECT has_function_privilege($1,'accqui_runtime.messaging_return_reminder_outbox_guard()','EXECUTE') AS allowed", [role])).rows[0].allowed, false);
    }
    assert.equal((await admin.query("SELECT has_function_privilege('return_reminders_local_outsider','accqui_runtime.messaging_return_reminder_dispatch_context(text,uuid,text,jsonb)','EXECUTE') AS allowed")).rows[0].allowed, false);
    await assert.rejects(runtime.query("SELECT * FROM accqui_runtime.return_reminder_claims"), code("42501"));
    assert.deepEqual((await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='accqui_runtime.return_reminder_claims'::regclass")).rows[0], { relrowsecurity: true, relforcerowsecurity: true });
  });
  it("binds the source atomically, denies missing/forged context and rolls back failed enqueue", async () => {
    const input = await f(), claimed = await claim(input), client = await runtime.connect();
    try {
      await client.query("BEGIN"); await enqueue(input, claimed.token, client); await client.query("ROLLBACK");
      assert.equal((await migrator.query("SELECT status,dispatch_selection FROM accqui_runtime.return_reminder_claims WHERE due_key=$1", [input.key])).rows[0].status, "claimed");
      for (const selection of [null, { ...input.selection, extra: true }, { ...input.selection, recipient: { memberId: randomUUID(), uid: "forged" } }]) {
        await assert.rejects(enqueue(input, claimed.token, runtime, selection), code("22023"));
      }
      assert.equal((await migrator.query("SELECT count(*)::int AS count FROM public.email_outbox WHERE vars->>'returnReminderKey'=$1", [input.key])).rows[0].count, 0);
      await enqueue(input, claimed.token);
      assert.deepEqual((await migrator.query("SELECT dispatch_selection FROM accqui_runtime.return_reminder_claims WHERE due_key=$1", [input.key])).rows[0].dispatch_selection, input.selection);
    } finally { client.release(); }
  });
  it("dispatch requires an actually claimed exact row and immutable marker/payload/member/contact", async () => {
    const input = await f(), row = await queued(input);
    assert.deepEqual(await inspect(input, row.id), { status: "refused" });
    assert.ok((await claimDue()).some(item => item.id === row.id));
    const result = await inspect(input, row.id); assert.equal(result.status, "reminder"); assert.equal(result.fingerprint, input.fingerprint);
    assert.deepEqual(result.selection, input.selection); assert.equal(result.expiresAt, input.expires);
    assert.deepEqual(await inspect(input, "direct-send"), result);
    for (const vars of [{}, { ...input.vars, returnReminderKey: hash("forged") }, { ...input.vars, consent: true }]) assert.deepEqual(await inspect(input, row.id, vars), { status: "refused" });
    assert.deepEqual(await inspect({ ...input, member: randomUUID() }, row.id), { status: "refused" });
    assert.deepEqual(await inspect({ ...input, email: "other@example.test" }, row.id), { status: "refused" });
    await assert.rejects(migrator.query("UPDATE public.email_outbox SET vars='{}' WHERE id=$1", [row.id]), code("42501"));
    await runtime.query("SELECT accqui_runtime.messaging_enqueue_batch($1,'rewards-promotion-v1',$2,NULL,$3)", [row.batch_id,
      JSON.stringify([{ to_email: input.email, vars: input.vars, entity_type: 'rewards_member', entity_id: input.member }]), (await now()).toISOString()]);
    assert.deepEqual(await inspect(input, row.id), { status: "refused" }); // ambiguous batch never picks a winner
  });
  it("current SQL suppression, expiry and 005 legacy/unbound rows deny dispatch", async () => {
    const input = await f(), row = await queued(input); await claimDue();
    await runtime.query("SELECT accqui_runtime.messaging_suppress_marketing_email($1)", [input.email]);
    assert.deepEqual(await inspect(input, row.id), { status: "refused" });
    const expired = await f(), expiredRow = await queued(expired); await claimDue();
    await migrator.query("UPDATE accqui_runtime.return_reminder_claims SET expires_at=clock_timestamp() WHERE due_key=$1", [expired.key]);
    assert.deepEqual(await inspect(expired, expiredRow.id), { status: "refused" });
    const old = await f(), claimed = await claim(old);
    const args = { templateKey: "rewards-promotion-v1", createdBy: null, recipients: [{ to: old.email, entityType: "rewards_member", entityId: old.member, vars: old.vars }] };
    const result = (await runtime.query("SELECT accqui_runtime.messaging_return_reminder_enqueue($1,$2,$3,$4) AS result", [old.key, claimed.token, JSON.stringify(args), (await now()).toISOString()])).rows[0].result;
    const oldRow = (await migrator.query("SELECT id FROM public.email_outbox WHERE batch_id=$1", [result.batchId])).rows[0]; await claimDue();
    assert.deepEqual(await inspect(old, oldRow.id), { status: "refused" });
  });
  it("overlapping dispatch claims use real SKIP LOCKED and cannot both claim the same reminder", async () => {
    const input = await f(), row = await queued(input), client = await runtime.connect();
    try {
      await client.query("BEGIN"); const held = await claimDue(client); assert.ok(held.some(item => item.id === row.id));
      const contenders = await Promise.all(Array.from({ length: 4 }, () => claimDue()));
      assert.equal(contenders.flat().filter(item => item.id === row.id).length, 0);
      await client.query("COMMIT"); assert.equal((await claimDue()).filter(item => item.id === row.id).length, 0);
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it("a real committed claim with its response discarded is quarantined, never recovered/replayed", async () => {
    const input = await f(), row = await queued(input); await claimDue(); // durable commit; discard response deliberately
    const recovered = await claimDue(runtime, new Date((await now()).getTime() + 1).toISOString());
    assert.equal(recovered.filter(item => item.id === row.id).length, 0);
    assert.deepEqual(await state(row.id), { status: "failed", error: "reminder_reconciliation_required", next_attempt_at: null });
    assert.equal((await claim(input)).status, "reconciliation_required");
    assert.deepEqual(await inspect(input, row.id), { status: "refused" });
    await assert.rejects(migrator.query("UPDATE public.email_outbox SET status='queued' WHERE id=$1", [row.id]), code("42501"));
    assert.equal((await claimDue(runtime, new Date((await now()).getTime() + 1000).toISOString())).filter(item => item.id === row.id).length, 0);
  });
  it("failed terminal bookkeeping and provider-failure backoff never regain dispatch authority", async () => {
    const input = await f(), row = await queued(input); await claimDue();
    const client = await runtime.connect();
    try {
      await client.query("BEGIN"); await client.query("SELECT accqui_runtime.messaging_update_outbox($1,'failed',NULL,NULL,'reminder_dispatch_mismatch',NULL)", [row.id]);
      await client.query("ROLLBACK"); // actual refused settlement rollback, not mocked recovery
    } finally { client.release(); }
    await claimDue(runtime, new Date((await now()).getTime() + 1).toISOString());
    assert.equal((await state(row.id)).status, "failed"); assert.equal((await claim(input)).status, "reconciliation_required");
    const retry = await f(), retryRow = await queued(retry); await claimDue();
    await runtime.query("SELECT accqui_runtime.messaging_update_outbox($1,'queued',1,$2,'synthetic provider uncertainty',NULL)", [retryRow.id, (await now()).toISOString()]);
    assert.deepEqual(await state(retryRow.id), { status: "failed", error: "reminder_reconciliation_required", next_attempt_at: null });
    assert.equal((await claimDue()).filter(item => item.id === retryRow.id).length, 0);
  });
  it("cancelled/sent reminder replay stays terminal while essential recovery still works", async () => {
    const cancelled = await f(), row = await queued(cancelled);
    await runtime.query("SELECT accqui_runtime.messaging_cancel_batch($1)", [row.batch_id]); assert.equal((await claim(cancelled)).status, "refused");
    await assert.rejects(migrator.query("UPDATE public.email_outbox SET status='sending' WHERE id=$1", [row.id]), code("42501"));
    const sent = await f(), sentRow = await queued(sent); await claimDue();
    await runtime.query("SELECT accqui_runtime.messaging_update_outbox($1,'sent',NULL,NULL,NULL,$2)", [sentRow.id, (await now()).toISOString()]);
    assert.deepEqual(await inspect(sent, sentRow.id), { status: "refused" });
    await assert.rejects(migrator.query("UPDATE public.email_outbox SET status='queued' WHERE id=$1", [sentRow.id]), code("42501"));
    const batch = randomUUID(); await runtime.query("SELECT accqui_runtime.messaging_enqueue_batch($1,'verify-email',$2,NULL,$3)",
      [batch, JSON.stringify([{ to_email: "essential@example.test", vars: {} }]), (await now()).toISOString()]);
    const essential = (await migrator.query("SELECT id FROM public.email_outbox WHERE batch_id=$1", [batch])).rows[0].id;
    assert.ok((await claimDue()).some(item => item.id === essential));
    assert.ok((await claimDue(runtime, new Date((await now()).getTime() + 1).toISOString())).some(item => item.id === essential));
    assert.equal((await state(essential)).status, "sending");
    assert.equal((await migrator.query("SELECT count(*)::int AS count FROM public.email_sends")).rows[0].count, 0);
    await migrator.query(await source("002_messaging_acceptance.sql"));
  });
});
