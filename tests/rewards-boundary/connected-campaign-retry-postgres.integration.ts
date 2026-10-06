import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Client } from "pg";
const enabled = process.env.RETURN_REMINDERS_LOCAL_POSTGRES === "1";
const port = process.env.RETURN_REMINDERS_LOCAL_POSTGRES_PORT;
if (enabled && (!/^[1-9]\d{0,4}$/.test(port ?? "") || Number(port) > 65535)) throw new Error("Disposable loopback PostgreSQL required.");
const owner = "accqui-platform-migrate-stg@accqui-rewards-production.iam";
const runtimeRole = "accqui-platform-runtime-stg@accqui-rewards-production.iam";
const config = (user: string) => ({ host: "127.0.0.1", port: Number(port), database: "accqui_platform", user,
  connectionTimeoutMillis: 3000, options: "-c statement_timeout=10000 -c lock_timeout=3000" });
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const migration = async (name: string) => (await readFile(new URL(`../../infra/gcp/sql/messaging/${name}`, import.meta.url), "utf8"))
  .replace(/^\\set ON_ERROR_STOP on\s*/u, "");
describe("campaign retry: actual isolated PG17; synthetic timing, no source/provider authority", { skip: !enabled, concurrency: false }, () => {
  let admin: Client, publisher: Client, runtime: Client, contender: Client;
  before(async () => {
    const pg = createRequire(import.meta.url)("pg") as typeof import("pg");
    admin = new pg.Client(config("postgres")); await admin.connect();
    const initial = (await admin.query("SELECT current_setting('server_version_num')::integer AS version,to_regnamespace('accqui_runtime') AS schema")).rows[0];
    assert.equal(initial.schema, null); assert.ok(initial.version >= 170000 && initial.version < 180000);
    console.log(`Actual disposable PostgreSQL ${initial.version}; synthetic roles/records only.`);
    for (const role of [owner, runtimeRole]) await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
    await admin.query(`GRANT CREATE ON SCHEMA public TO "${owner}"; CREATE SCHEMA accqui_runtime AUTHORIZATION "${owner}"`);
    publisher = new pg.Client(config(owner)); await publisher.connect();
    await publisher.query("CREATE TABLE accqui_runtime.schema_migrations(migration_key text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())");
    for (const name of ["001_messaging_runtime.sql", "003_staging_runtime_acl_repair.sql", "004_marketing_suppression.sql",
      "005_return_reminder_claims.sql", "006_return_reminder_dispatch.sql", "007_return_reminder_authority.sql"]) await publisher.query(await migration(name));
    runtime = new pg.Client(config(runtimeRole)); await runtime.connect();
    contender = new pg.Client(config(runtimeRole)); await contender.connect();
  });
  after(async () => { for (const db of [contender, runtime, publisher, admin]) await db?.end(); });
  beforeEach(async () => {
    await publisher.query("UPDATE accqui_runtime.return_reminder_source_authority SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL");
    await publisher.query("UPDATE accqui_runtime.return_reminder_campaign_authority SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL");
    await publisher.query("UPDATE accqui_runtime.return_reminder_audience_cursor SET source_id=NULL,slot=NULL,issued_page=0");
  });
  const page = async (limit = 25, db = runtime) => (await db.query(
    "SELECT accqui_runtime.messaging_return_reminder_audience_page($1::integer) AS result", [limit])).rows[0].result as Selection[];
  type Selection = { recipient: { memberId: string; uid: string }; campaignId: string; campaignVersion: string;
    source: { kind: "saved_offer"; id: string; version: string }; slot: number };
  async function fixture(duration = 3_600_000) {
    const source = randomUUID(), campaign = randomUUID(), member = randomUUID(), partner = randomUUID(), offer = randomUUID();
    const clock = new Date((await publisher.query("SELECT clock_timestamp() AS clock")).rows[0].clock).getTime();
    const expires = new Date(clock + duration);
    const selection: Selection = { recipient: { memberId: member, uid: `synthetic-${member}` }, campaignId: campaign,
      campaignVersion: "c".repeat(64), source: { kind: "saved_offer", id: source, version: "a".repeat(64) }, slot: 0 };
    const timing = { offsetsMillis: [0], expiresAfterMillis: 7_200_000, queueDelayMillis: 0, maxSnapshotAgeMillis: 30_000,
      minContactGapMillis: 0, memberWindowMillis: 60_000, maxPerMember: 10, contactWindowMillis: 60_000, maxPerContact: 10 };
    await publisher.query(`INSERT INTO accqui_runtime.return_reminder_campaign_authority
      (id,version,partner_id,offer_id,review_id,funding_review_id,approved_by,approved_at,window_starts_at,window_ends_at,timing,draft)
      VALUES ($1,$2,$3,$4,'synthetic-review','synthetic-funding','synthetic-operator',$5,$5,$6,$7,$8)`,
    [campaign, selection.campaignVersion, partner, offer, new Date(clock - 60_000), expires, JSON.stringify(timing),
      JSON.stringify({ subject: "Synthetic", heading: "Synthetic", message: "No real content." })]);
    await publisher.query(`INSERT INTO accqui_runtime.return_reminder_source_authority
      (id,version,campaign_id,campaign_version,partner_id,offer_id,member_id,uid,kind,anchor_at,review_id,approved_by,approved_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'saved_offer',$9,'synthetic-source','synthetic-operator',$9)`,
    [source, selection.source.version, campaign, selection.campaignVersion, partner, offer, member, selection.recipient.uid, new Date(clock - 60_000)]);
    // Same ordered occurrence bytes as the existing planReturnReminder.
    const key = hash(JSON.stringify({ memberId: member, campaignId: campaign, campaignVersion: selection.campaignVersion,
      source: selection.source, slot: 0 }));
    return { selection, source, member, campaign, key, expires, email: `${member}@synthetic.example.test` };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const pending = async (f: Fixture) => (await publisher.query(
    "SELECT due_key,expires_at,last_issued_page,completed_at FROM accqui_runtime.return_reminder_audience_pending WHERE source_id=$1", [f.source])).rows[0];
  async function claim(f: Fixture, db = runtime, maxPerMember = 10) {
    return (await db.query("SELECT accqui_runtime.messaging_return_reminder_claim($1,$2,$3,$4,$5,$6::jsonb) AS result",
      [f.key, "f".repeat(64), f.member, hash(f.email), f.expires,
        JSON.stringify({ minContactGapMillis: 0, memberWindowMillis: 60_000, maxPerMember, contactWindowMillis: 60_000, maxPerContact: 10 })])).rows[0].result;
  }
  it("commits pending with issuance; successful selection/lost response is not acknowledgement", async () => {
    const f = await fixture(); assert.deepEqual(await page(), [f.selection]);
    const row = await pending(f); assert.equal(row.due_key, f.key); assert.equal(row.completed_at, null);
    assert.equal(new Date(row.expires_at).getTime(), f.expires.getTime());
    assert.deepEqual(await page(25, contender), [f.selection]); // New connection/process after response loss.
    assert.equal((await publisher.query("SELECT count(*)::integer AS n FROM accqui_runtime.return_reminder_claims")).rows[0].n, 0);
  });
  it("controlled I/O timeout after one positive candidate loses neither issued occurrence", async () => {
    const a = await fixture(), b = await fixture(); const issued = await page(); assert.equal(issued.length, 2);
    // Selection success is deliberately not a database checkpoint. The later
    // synthetic source await times out; no claim or enqueue was attempted.
    await assert.rejects(Promise.race([new Promise(() => {}), new Promise((_resolve, reject) =>
      setTimeout(() => reject(new Error("controlled source deadline")), 20))]), /controlled source deadline/);
    await contender.query("SET lock_timeout='100ms'"); // No issuance lock survives the I/O await.
    assert.deepEqual(new Set((await page(25, contender)).map(s => s.source.id)), new Set([a.source, b.source]));
    assert.equal((await pending(a)).completed_at, null); assert.equal((await pending(b)).completed_at, null);
  });
  it("alternates fresh discovery and oldest retries without rewinding on unknown results", async () => {
    const fixtures = await Promise.all(Array.from({ length: 6 }, () => fixture()));
    const first = await page(2); const second = await page(2); assert.deepEqual(second, first);
    const third = await page(2); assert.ok(third.every(s => !first.some(old => old.source.id === s.source.id)));
    const seen = new Set([...first, ...third].map(s => s.source.id));
    for (let i = 0; i < 8; i++) for (const s of await page(2)) seen.add(s.source.id);
    assert.equal(seen.size, fixtures.length);
  });
  it("page transaction rollback restores both discovery cursor and pending issuance", async () => {
    const f = await fixture(); await runtime.query("BEGIN"); assert.deepEqual(await page(25, runtime), [f.selection]);
    await runtime.query("ROLLBACK"); assert.equal(await pending(f), undefined);
    assert.equal((await publisher.query("SELECT issued_page::integer AS n FROM accqui_runtime.return_reminder_audience_cursor")).rows[0].n, 0);
    assert.deepEqual(await page(), [f.selection]);
  });
  it("rolled-back claim stays pending; discarded committed claim response cannot create another claim", async () => {
    const f = await fixture(); await page(); await runtime.query("BEGIN"); assert.equal((await claim(f)).status, "claimed");
    await runtime.query("ROLLBACK"); assert.deepEqual(await page(), [f.selection]);
    assert.equal((await claim(f, contender)).status, "claimed"); // Discard response/token as a crash model.
    assert.deepEqual(await page(), []); assert.ok((await pending(f)).completed_at);
    assert.equal((await claim(f)).status, "busy"); // Existing durable quarantine, no timer takeover.
    assert.equal((await publisher.query("SELECT count(*)::integer AS n FROM accqui_runtime.return_reminder_claims WHERE due_key=$1", [f.key])).rows[0].n, 1);
  });
  it("cap refusal without a durable claim remains retryable, not a fabricated terminal acknowledgement", async () => {
    const f = await fixture(); await page(); assert.equal((await claim(f, runtime, 0)).code, "reminder_cap_reached");
    assert.deepEqual(await page(), [f.selection]); assert.equal((await pending(f)).completed_at, null);
  });
  it("concurrent retry contenders share the original durable claim and cannot reserve two batches", async () => {
    const f = await fixture(); await page();
    const outcomes = await Promise.all([claim(f, runtime), claim(f, contender)]);
    assert.deepEqual(outcomes.map(value => value.status).sort(), ["busy", "claimed"]);
    assert.deepEqual(await page(), []);
    const counts = (await publisher.query("SELECT count(*)::integer AS claims,count(DISTINCT batch_id)::integer AS batches FROM accqui_runtime.return_reminder_claims WHERE due_key=$1", [f.key])).rows[0];
    assert.deepEqual(counts, { claims: 1, batches: 1 });
  });
  it("existing 006 enqueue and replay produce one outbox row; pending never revives it", async () => {
    const f = await fixture(); await page(); const admitted = await claim(f); assert.equal(admitted.status, "claimed");
    const args = { templateKey: "rewards-promotion-v1", createdBy: null,
      recipients: [{ to: f.email, entityType: "rewards_member", entityId: f.member, vars: {} }] };
    const queued = (await runtime.query("SELECT accqui_runtime.messaging_return_reminder_enqueue($1,$2,$3::jsonb,clock_timestamp(),$4::jsonb) AS result",
      [f.key, admitted.token, JSON.stringify(args), JSON.stringify(f.selection)])).rows[0].result;
    assert.equal(queued.status, "queued"); assert.deepEqual(await page(), []);
    assert.equal((await claim(f, contender)).batchId, queued.batchId);
    const counts = (await publisher.query("SELECT (SELECT count(*)::integer FROM public.email_outbox WHERE batch_id=$1) AS outbox,(SELECT count(*)::integer FROM public.email_sends) AS sends", [queued.batchId])).rows[0];
    assert.deepEqual(counts, { outbox: 1, sends: 0 });
  });
  it("actual database-clock expiry stops unknown retries without deleting claims or extending authority", async () => {
    const f = await fixture(350); assert.deepEqual(await page(), [f.selection]);
    await new Promise(resolve => setTimeout(resolve, 450));
    assert.deepEqual(await page(), []); assert.equal((await pending(f)).completed_at, null);
    assert.equal(new Date((await pending(f)).expires_at).getTime(), f.expires.getTime());
    assert.equal((await publisher.query("SELECT count(*)::integer AS n FROM accqui_runtime.return_reminder_claims WHERE due_key=$1", [f.key])).rows[0].n, 0);
  });
  it("current source/campaign revocation excludes pending work and cannot be reinstated", async () => {
    for (const kind of ["source", "campaign"]) {
      const f = await fixture(); await page();
      await publisher.query(`UPDATE accqui_runtime.return_reminder_${kind}_authority SET revoked_at=clock_timestamp() WHERE id=$1`, [kind === "source" ? f.source : f.campaign]);
      assert.ok(!(await page()).some(s => s.source.id === f.source));
      await assert.rejects(publisher.query(`UPDATE accqui_runtime.return_reminder_${kind}_authority SET revoked_at=NULL WHERE id=$1`, [kind === "source" ? f.source : f.campaign]),
        error => (error as { code: string }).code === "42501");
    }
  });
  it("pending is private forced-RLS state; runtime cannot read, edit or acknowledge it", async () => {
    for (const sql of ["SELECT * FROM accqui_runtime.return_reminder_audience_pending",
      "UPDATE accqui_runtime.return_reminder_audience_pending SET completed_at=clock_timestamp()",
      "DELETE FROM accqui_runtime.return_reminder_audience_pending"]) await assert.rejects(runtime.query(sql), error => (error as { code: string }).code === "42501");
    const row = (await publisher.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='accqui_runtime.return_reminder_audience_pending'::regclass")).rows[0];
    assert.deepEqual(row, { relrowsecurity: true, relforcerowsecurity: true });
  });
});
