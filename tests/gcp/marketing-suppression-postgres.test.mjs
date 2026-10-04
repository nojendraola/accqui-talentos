// This test only accepts the disposable runner's explicit random loopback port.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import pg from 'pg';

const enabled = process.env.MARKETING_LOCAL_POSTGRES === '1';
const port = process.env.MARKETING_LOCAL_POSTGRES_PORT;
if (enabled && (!/^[1-9]\d{0,4}$/.test(port ?? '') || Number(port) > 65535)) {
  throw new Error('Expected disposable local PostgreSQL port.');
}
const migrationRole = 'accqui-platform-migrate-stg@accqui-rewards-production.iam';
const runtimeRole = 'accqui-platform-runtime-stg@accqui-rewards-production.iam';
const localClient = (user) => new pg.Client({ host: '127.0.0.1', port: Number(port), database: 'accqui_platform', user });
const sql = async (name) => (await readFile(new URL(`../../infra/gcp/sql/messaging/${name}`, import.meta.url), 'utf8'))
  .replace(/^\\set ON_ERROR_STOP on\s*/u, '');
const denied = (error) => error.code === '42501';

describe('GCP marketing suppression: fresh PG17 and actual restricted runtime role', { skip: !enabled }, () => {
  let admin, migrator, runtime, outsider;
  before(async () => {
    admin = localClient('postgres'); await admin.connect();
    const initial = await admin.query(`SELECT current_database() AS database, to_regnamespace('accqui_runtime') AS schema`);
    assert.deepEqual(initial.rows[0], { database: 'accqui_platform', schema: null });
    for (const role of [migrationRole, runtimeRole, 'marketing_outsider']) {
      await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
    }
    await admin.query(`GRANT CREATE ON SCHEMA public TO "${migrationRole}";
      CREATE SCHEMA accqui_runtime AUTHORIZATION "${migrationRole}"`);
    migrator = localClient(migrationRole); await migrator.connect();
    await migrator.query('CREATE TABLE accqui_runtime.schema_migrations (migration_key text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    await migrator.query(await sql('001_messaging_runtime.sql'));
    await migrator.query(await sql('004_marketing_suppression.sql'));
    runtime = localClient(runtimeRole); await runtime.connect();
    outsider = localClient('marketing_outsider'); await outsider.connect();
  });
  after(async () => { for (const client of [outsider, runtime, migrator, admin]) await client?.end(); });
  const status = async (email) => (await runtime.query(
    'SELECT * FROM accqui_runtime.messaging_marketing_suppression_status($1)', [email])).rows;
  const essentialBlocked = async (email) => (await runtime.query(
    'SELECT accqui_runtime.messaging_is_suppressed($1) AS blocked', [email])).rows[0].blocked;
  const suppress = async (email, reason) => runtime.query(
    'SELECT accqui_runtime.messaging_suppress_email($1,$2,$3)', [email, reason, 'synthetic-test']);

  it('registers only the expected migrations and exposes a bounded v1 result', async () => {
    const registry = await migrator.query('SELECT migration_key FROM accqui_runtime.schema_migrations ORDER BY migration_key');
    assert.deepEqual(registry.rows.map((row) => row.migration_key), ['messaging/001_messaging_runtime', 'messaging/004_marketing_suppression']);
    assert.deepEqual(await status('new@example.test'), [{ contract_version: 1, suppressed: false }]);
  });
  it('durably opts out with normalized address, idempotent replay and unchanged first timestamp', async () => {
    const query = 'SELECT * FROM accqui_runtime.messaging_suppress_marketing_email($1)';
    assert.deepEqual((await runtime.query(query, ['  Member@Example.Test  '])).rows, [{ contract_version: 1, suppressed: true }]);
    const first = await migrator.query('SELECT created_at FROM accqui_runtime.marketing_email_suppressions');
    await runtime.query(query, ['member@example.test']);
    const replay = await migrator.query('SELECT created_at FROM accqui_runtime.marketing_email_suppressions');
    assert.deepEqual(replay.rows, first.rows);
    assert.deepEqual(await status('MEMBER@example.test'), [{ contract_version: 1, suppressed: true }]);
    assert.equal(await essentialBlocked('member@example.test'), false);
  });
  it('keeps the exact legacy unsubscribe marketing-only; unknown reasons remain hard blocks', async () => {
    await suppress('legacy@example.test', 'unsubscribe');
    assert.equal(await essentialBlocked('legacy@example.test'), false);
    assert.deepEqual(await status('legacy@example.test'), [{ contract_version: 1, suppressed: true }]);
    for (const [index, reason] of ['hard_bounce', 'complaint', 'unsubscribed', 'Unsubscribe', 'unknown'].entries()) {
      const email = `hard${index}@example.test`;
      await suppress(email, reason);
      assert.equal(await essentialBlocked(email), true);
      assert.deepEqual(await status(email), [{ contract_version: 1, suppressed: true }]);
    }
  });
  it('escalates an old opt-out to hard bounce and never weakens a hard block', async () => {
    await suppress('escalation@example.test', 'unsubscribe');
    const first = (await migrator.query('SELECT created_at FROM public.email_suppressions WHERE email=$1', ['escalation@example.test'])).rows;
    await suppress('escalation@example.test', 'hard_bounce');
    await suppress('escalation@example.test', 'unsubscribe');
    const final = await migrator.query('SELECT reason,created_at FROM public.email_suppressions WHERE email=$1', ['escalation@example.test']);
    assert.equal(final.rows[0].reason, 'hard_bounce');
    assert.deepEqual(final.rows.map(({ created_at }) => ({ created_at })), first);
    assert.equal(await essentialBlocked('escalation@example.test'), true);
  });
  it('rejects malformed recipients without exposing input values or writing rows', async () => {
    const before = (await migrator.query('SELECT count(*)::integer AS count FROM accqui_runtime.marketing_email_suppressions')).rows;
    for (const email of [null, '', 'not-email', 'a@@example.test', 'a@-example.test', 'a@localhost', 'a b@example.test', 'a\n@example.test', 'a'.repeat(255)]) {
      await assert.rejects(runtime.query('SELECT * FROM accqui_runtime.messaging_suppress_marketing_email($1)', [email]),
        (error) => error.code === '22023' && error.message === 'invalid marketing recipient');
      await assert.rejects(status(email), (error) => error.code === '22023');
    }
    assert.deepEqual((await migrator.query('SELECT count(*)::integer AS count FROM accqui_runtime.marketing_email_suppressions')).rows, before);
  });
  it('denies direct table reads/writes, private helper execution and outsider access', async () => {
    for (const query of ['SELECT * FROM accqui_runtime.marketing_email_suppressions',
      "INSERT INTO accqui_runtime.marketing_email_suppressions(email) VALUES ('bypass@example.test')",
      'DELETE FROM accqui_runtime.marketing_email_suppressions',
      "SELECT accqui_runtime.marketing_normalized_email('bypass@example.test')"]) {
      await assert.rejects(runtime.query(query), denied);
    }
    await assert.rejects(outsider.query("SELECT * FROM accqui_runtime.messaging_suppress_marketing_email('outside@example.test')"), denied);
    const role = (await runtime.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.deepEqual(role, { rolsuper: false, rolbypassrls: false });
  });
  it('enforces RLS and private SECURITY DEFINER search paths under the migration owner', async () => {
    const flags = await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='accqui_runtime.marketing_email_suppressions'::regclass");
    assert.deepEqual(flags.rows[0], { relrowsecurity: true, relforcerowsecurity: true });
    const functions = await admin.query(`SELECT proname,prosecdef,proconfig,pg_get_userbyid(proowner) AS owner FROM pg_proc
      WHERE oid IN ('accqui_runtime.messaging_marketing_suppression_status(text)'::regprocedure,
        'accqui_runtime.messaging_suppress_marketing_email(text)'::regprocedure)`);
    assert.equal(functions.rowCount, 2);
    for (const row of functions.rows) {
      assert.equal(row.prosecdef, true); assert.deepEqual(row.proconfig, ['search_path=""']); assert.equal(row.owner, migrationRole);
    }
  });
  it('refuses wrong actor and duplicate application without mutating the accepted schema', async () => {
    await assert.rejects(admin.query(await sql('004_marketing_suppression.sql')), denied); await admin.query('ROLLBACK');
    await assert.rejects(migrator.query(await sql('004_marketing_suppression.sql')), (error) => error.code === '42P07'); await migrator.query('ROLLBACK');
    assert.deepEqual(await status('member@example.test'), [{ contract_version: 1, suppressed: true }]);
  });
});
