import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";
import type { Client } from "pg";
const enabled = process.env.RETURN_REMINDERS_LOCAL_POSTGRES === "1";
const port = process.env.RETURN_REMINDERS_LOCAL_POSTGRES_PORT;
if (enabled && (!/^[1-9]\d{0,4}$/.test(port ?? "") || Number(port) > 65535)) throw new Error("Disposable loopback PostgreSQL required.");
const owner = "accqui-platform-migrate-stg@accqui-rewards-production.iam";
const roles = ["accqui-platform-runtime-stg@accqui-rewards-production.iam", "accqui-platform-runtime-prod@accqui-rewards-production.iam"];
const config = (user: string) => ({ host: "127.0.0.1", port: Number(port), database: "accqui_platform", user,
  connectionTimeoutMillis: 3000, options: "-c statement_timeout=10000 -c lock_timeout=3000" });
const sql = async (name: string) => (await readFile(new URL(`../../infra/gcp/sql/messaging/${name}`, import.meta.url), "utf8"))
  .replace(/^\\set ON_ERROR_STOP on\s*/u, "");
const denied = (error: unknown) => (error as { code?: string }).code === "42501";
describe("connected campaign: actual disposable PG17 authority projection / synthetic reviewed records", { skip: !enabled, concurrency: false }, () => {
  let admin: Client, migrator: Client, runtime: Client, prod: Client, outsider: Client;
  let baseline: unknown;
  const snapshot = async () => (await migrator.query("SELECT oid::text,pg_get_functiondef(oid),proacl::text FROM pg_proc WHERE pronamespace='accqui_runtime'::regnamespace ORDER BY oid")).rows;
  before(async () => {
    const pg = createRequire(import.meta.url)("pg") as typeof import("pg");
    admin = new pg.Client(config("postgres")); await admin.connect();
    const initial = (await admin.query("SELECT current_setting('server_version_num')::integer AS version,to_regnamespace('accqui_runtime') AS schema")).rows[0];
    assert.equal(initial.schema, null); assert.ok(initial.version >= 170000 && initial.version < 180000);
    console.log(`Actual disposable PostgreSQL ${initial.version}; no hosted connection.`);
    for (const role of [owner, ...roles, "connected_campaign_outsider"]) {
      await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
    }
    await admin.query(`GRANT CREATE ON SCHEMA public TO "${owner}"; CREATE SCHEMA accqui_runtime AUTHORIZATION "${owner}"`);
    migrator = new pg.Client(config(owner)); await migrator.connect();
    await migrator.query("CREATE TABLE accqui_runtime.schema_migrations(migration_key text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())");
    for (const name of ["001_messaging_runtime.sql", "003_staging_runtime_acl_repair.sql", "004_marketing_suppression.sql",
      "005_return_reminder_claims.sql", "006_return_reminder_dispatch.sql"]) await migrator.query(await sql(name));
    runtime = new pg.Client(config(roles[0])); await runtime.connect(); prod = new pg.Client(config(roles[1])); await prod.connect();
    outsider = new pg.Client(config("connected_campaign_outsider")); await outsider.connect(); baseline = await snapshot();
  });
  after(async () => { for (const db of [outsider, prod, runtime, migrator, admin]) await db?.end(); });
  const read = async (selection: unknown, db = runtime) => (await db.query(
    "SELECT accqui_runtime.messaging_return_reminder_current_authority($1::jsonb) AS result", [JSON.stringify(selection)])).rows[0].result;
  const page = async (limit = 25, db = runtime) => (await db.query(
    "SELECT accqui_runtime.messaging_return_reminder_audience_page($1::integer) AS result", [limit])).rows[0].result as Record<string, unknown>[];
  async function fixture(options: { future?: boolean; expired?: boolean; offset?: number } = {}) {
    const ids = { source: randomUUID(), campaign: randomUUID(), member: randomUUID(), partner: randomUUID(), offer: randomUUID() };
    const clock = new Date((await migrator.query("SELECT clock_timestamp() AS clock")).rows[0].clock).getTime();
    const selection = { recipient: { memberId: ids.member, uid: `synthetic-${ids.member}` }, campaignId: ids.campaign,
      campaignVersion: "c".repeat(64), source: { kind: "saved_offer", id: ids.source, version: "a".repeat(64) }, slot: 0 };
    const timing = { offsetsMillis: [options.offset ?? 0], expiresAfterMillis: 7_200_000, queueDelayMillis: 1000, maxSnapshotAgeMillis: 30_000,
      minContactGapMillis: 0, memberWindowMillis: 60_000, maxPerMember: 2, contactWindowMillis: 60_000, maxPerContact: 2 };
    await migrator.query(`INSERT INTO accqui_runtime.return_reminder_campaign_authority
      (id,version,partner_id,offer_id,review_id,funding_review_id,approved_by,approved_at,window_starts_at,window_ends_at,timing,draft)
      VALUES ($1,$2,$3,$4,'synthetic-independent-review','synthetic-funding-review','synthetic-operator',$5,$6,$7,$8,$9)`,
    [ids.campaign, selection.campaignVersion, ids.partner, ids.offer, new Date(clock - 3600_000),
      new Date(clock + (options.future ? 3600_000 : -3600_000)), new Date(clock + (options.expired ? -1000 : options.future ? 7200_000 : 3600_000)),
      JSON.stringify(timing), JSON.stringify({ subject: "Synthetic", heading: "Synthetic", message: "No real content." })]);
    await migrator.query(`INSERT INTO accqui_runtime.return_reminder_source_authority
      (id,version,campaign_id,campaign_version,partner_id,offer_id,member_id,uid,kind,anchor_at,review_id,approved_by,approved_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'saved_offer',$9,'synthetic-source-review','synthetic-operator',$10)`,
    [ids.source, selection.source.version, ids.campaign, selection.campaignVersion, ids.partner, ids.offer, ids.member, selection.recipient.uid,
      new Date(clock - 60_000), new Date(clock - 3600_000)]);
    return { ids, selection };
  }
  it("refuses runtime migration, rolls back 007 cleanly, preserves all 001–006 functions", async () => {
    await assert.rejects(runtime.query(await sql("007_return_reminder_authority.sql")), denied); await runtime.query("ROLLBACK");
    const migration = await sql("007_return_reminder_authority.sql");
    await migrator.query(migration.replace(/COMMIT;\s*$/, "ROLLBACK;"));
    assert.equal((await migrator.query("SELECT to_regclass('accqui_runtime.return_reminder_campaign_authority') AS name")).rows[0].name, null);
    assert.deepEqual(await snapshot(), baseline);
    await migrator.query(migration);
    const existing = (await snapshot() as { oid: string }[]).filter(row => (baseline as { oid: string }[]).some(old => old.oid === row.oid));
    assert.deepEqual(existing, baseline);
  });
  it("empty register yields no current authority or phantom audience", async () => {
    assert.deepEqual(await page(), []); assert.equal(await read({}), null);
    assert.equal((await migrator.query("SELECT count(*)::integer AS count FROM public.email_outbox")).rows[0].count, 0);
  });
  it("both runtime roles have execute-only reads; no writes/self approval or PUBLIC/outsider grants", async () => {
    for (const db of [runtime, prod]) {
      await assert.rejects(db.query("SELECT * FROM accqui_runtime.return_reminder_campaign_authority"), denied);
      await assert.rejects(db.query("INSERT INTO accqui_runtime.return_reminder_campaign_authority(id) VALUES (gen_random_uuid())"), denied);
      assert.deepEqual(await page(1, db), []);
    }
    await assert.rejects(page(1, outsider), denied);
    const policies = (await migrator.query("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname IN ('return_reminder_campaign_authority','return_reminder_source_authority','return_reminder_audience_cursor')")).rows;
    assert.equal(policies.length, 3); assert.ok(policies.every(row => row.relrowsecurity && row.relforcerowsecurity));
  });
  it("projects exact approved current campaign/source version and bounded slot", async () => {
    const f = await fixture(); const result = await read(f.selection);
    assert.equal(result.campaign.version, f.selection.campaignVersion); assert.equal(result.sourceApproval.version, f.selection.source.version);
    assert.equal(result.sourceApproval.revokedAt, null); assert.equal(result.campaignApproval.revokedAt, null);
    assert.equal(result.recipient.uid, f.selection.recipient.uid);
    await migrator.query("UPDATE accqui_runtime.return_reminder_audience_cursor SET source_id=NULL,slot=NULL");
    const selected = await page(1); assert.equal(selected.length, 1);
    await assert.rejects(page(26), error => (error as { code: string }).code === "22023");
  });
  it("mismatched UID/member/source/campaign version returns no authority", async () => {
    const f = await fixture();
    for (const value of [{ ...f.selection, recipient: { ...f.selection.recipient, uid: "wrong" } },
      { ...f.selection, recipient: { ...f.selection.recipient, memberId: randomUUID() } },
      { ...f.selection, campaignVersion: "e".repeat(64) }, { ...f.selection, source: { ...f.selection.source, version: "e".repeat(64) } }]) assert.equal(await read(value), null);
  });
  it("actual committed source revocation is read fresh by a separate runtime connection", async () => {
    const f = await fixture(); assert.ok(await read(f.selection));
    await migrator.query("UPDATE accqui_runtime.return_reminder_source_authority SET revoked_at=clock_timestamp() WHERE id=$1", [f.ids.source]);
    assert.equal(await read(f.selection), null); assert.equal(await read(f.selection, prod), null);
  });
  it("actual committed campaign revocation excludes its source from the SQL audience", async () => {
    const f = await fixture(); assert.ok(await read(f.selection));
    await migrator.query("UPDATE accqui_runtime.return_reminder_campaign_authority SET revoked_at=clock_timestamp() WHERE id=$1", [f.ids.campaign]);
    assert.equal(await read(f.selection), null);
    await migrator.query("UPDATE accqui_runtime.return_reminder_audience_cursor SET source_id=NULL,slot=NULL");
    assert.ok(!(await page()).some(value => (value as { source: { id: string } }).source.id === f.ids.source));
  });
  it("rejects rewriting approved campaign terms, source anchor, reinstatement and deletion", async () => {
    const f = await fixture();
    await assert.rejects(migrator.query("UPDATE accqui_runtime.return_reminder_campaign_authority SET draft='{}' WHERE id=$1", [f.ids.campaign]), denied);
    await assert.rejects(migrator.query("UPDATE accqui_runtime.return_reminder_source_authority SET anchor_at=clock_timestamp() WHERE id=$1", [f.ids.source]), denied);
    await migrator.query("UPDATE accqui_runtime.return_reminder_source_authority SET revoked_at=clock_timestamp() WHERE id=$1", [f.ids.source]);
    await assert.rejects(migrator.query("UPDATE accqui_runtime.return_reminder_source_authority SET revoked_at=NULL WHERE id=$1", [f.ids.source]), denied);
    await assert.rejects(migrator.query("DELETE FROM accqui_runtime.return_reminder_source_authority WHERE id=$1", [f.ids.source]), denied);
  });
  it("expired/future/not-due campaigns stay outside SQL selection", async () => {
    const expired = await fixture({ expired: true }), future = await fixture({ future: true }), notDue = await fixture({ offset: 3600_000 });
    assert.equal(await read(expired.selection), null); assert.equal(await read(future.selection), null);
    await migrator.query("UPDATE accqui_runtime.return_reminder_audience_cursor SET source_id=NULL,slot=NULL");
    const selections = await page(); const omitted: string[] = [expired, future, notDue].map(f => f.ids.source);
    assert.ok(selections.every(value => !omitted.includes((value as { source: { id: string } }).source.id)));
  });
  it("durable cursor advances while pending retries remain bounded across concurrent pages", async () => {
    for (let i = 0; i < 4; i++) await fixture();
    await migrator.query("UPDATE accqui_runtime.return_reminder_audience_cursor SET source_id=NULL,slot=NULL");
    const [a, b] = await Promise.all([page(2, runtime), page(2, prod)]);
    assert.equal(a.length, 2); assert.equal(b.length, 2);
    // Issuance is not a lease: contenders may retry the same pending work.
    // Existing 005 claims, not an I/O-duration timer, deduplicate admission.
    assert.ok(new Set([...a, ...b].map(value => JSON.stringify(value))).size >= 2);
    const seen = new Set([...a, ...b].map(value => JSON.stringify(value)));
    for (let i = 0; i < 12; i++) for (const item of await page(2)) seen.add(JSON.stringify(item));
    assert.ok(seen.size >= 4); // Fair discovery and retry, not permanent starvation.
  });
  it("007 makes no mail/outbox/send or financial writes and rejects duplicate migration", async () => {
    const counts = (await migrator.query("SELECT (SELECT count(*)::integer FROM public.email_outbox) AS outbox,(SELECT count(*)::integer FROM public.email_sends) AS sends")).rows[0];
    assert.deepEqual(counts, { outbox: 0, sends: 0 });
    await assert.rejects(migrator.query(await sql("007_return_reminder_authority.sql")), error => (error as { code: string }).code === "42P07");
    await migrator.query("ROLLBACK");
  });
});
