// Genuine isolated PG17 acceptance of actual SQL, not mocked PostgreSQL evidence.
// Synthetic members/addresses only. Does not invoke producers/providers or prove
// cross-service consent/source revocation at dispatch: that gate remains pending.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { after, before, describe, it } from 'node:test';
import type { Client, Pool, PoolClient } from 'pg';

// Lazy repo-installed dependency: a gated-off run does not load pg. Local tooling
// may link the read-only cache, but this source has no cache/host absolute path.
let pg: typeof import('pg');
const enabled = process.env.RETURN_REMINDERS_LOCAL_POSTGRES === '1';
const port = process.env.RETURN_REMINDERS_LOCAL_POSTGRES_PORT;
if (enabled && (!/^[1-9]\d{0,4}$/.test(port ?? '') || Number(port) > 65535)) {
  throw new Error('Expected disposable local PostgreSQL port.');
}
const migrationRole = 'accqui-platform-migrate-stg@accqui-rewards-production.iam';
const runtimeRoles = ['accqui-platform-runtime-stg@accqui-rewards-production.iam',
  'accqui-platform-runtime-prod@accqui-rewards-production.iam'];
const outsiderRole = 'return_reminders_local_outsider';
const config = (user: string) => ({ host: '127.0.0.1', port: Number(port), database: 'accqui_platform', user,
  connectionTimeoutMillis: 3_000, options: '-c statement_timeout=15000 -c lock_timeout=10000' });
const sql = async (name: string) => (await readFile(new URL(`../../infra/gcp/sql/messaging/${name}`, import.meta.url), 'utf8'))
  .replace(/^\\set ON_ERROR_STOP on\s*/u, '');
const errorCode = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
interface Limits {
  minContactGapMillis: number;
  memberWindowMillis: number;
  maxPerMember: number;
  contactWindowMillis: number;
  maxPerContact: number;
}
interface Fixture {
  key: string;
  fingerprint: string;
  member: string;
  email: string;
  contact: string;
  expires: string;
  scheduled: string;
  limits: Limits;
}
type Claim = { status: 'claimed'; token: string } | { status: 'busy' | 'reconciliation_required' }
  | { status: 'refused'; code: string } | { status: 'queued'; batchId: string; count: number };
type Enqueue = { status: 'queued'; batchId: string; count: number } | { status: 'refused'; code: string };
type SqlClient = Client | Pool | PoolClient;

// Explicit synthetic test values, never a selected real commercial schedule/cap.
function fixture(overrides: Partial<Fixture> = {}): Fixture {
  const email = `reminder-${randomUUID()}@example.test`;
  return { key: digest(randomUUID()), fingerprint: digest(randomUUID()), member: randomUUID(), email,
    contact: digest(email), expires: new Date(Date.now() + 3_600_000).toISOString(),
    scheduled: new Date(Date.now() + 60_000).toISOString(),
    limits: { minContactGapMillis: 0, memberWindowMillis: 60_000, maxPerMember: 10,
      contactWindowMillis: 60_000, maxPerContact: 10 }, ...overrides };
}
const signatures = [
  'accqui_runtime.messaging_return_reminder_claim(text,text,uuid,text,timestamptz,jsonb)',
  'accqui_runtime.messaging_return_reminder_enqueue(text,uuid,jsonb,timestamptz)',
  'accqui_runtime.messaging_return_reminder_refuse(text,uuid)',
];

describe('return reminders: actual disposable PostgreSQL 17 / restricted roles', { skip: !enabled, concurrency: false }, () => {
  let admin: Client;
  let migrator: Client;
  let outsider: Client;
  let prod: Client;
  let runtime: Pool;
  let baselineFunctions: unknown;
  const claim = async (f: Fixture, db: SqlClient = runtime): Promise<Claim> => (await db.query(
    'SELECT accqui_runtime.messaging_return_reminder_claim($1,$2,$3,$4,$5,$6) AS result',
    [f.key, f.fingerprint, f.member, f.contact, f.expires, JSON.stringify(f.limits)])).rows[0].result;
  const args = (f: Fixture) => ({ templateKey: 'rewards-promotion-v1', createdBy: null,
    recipients: [{ to: f.email, entityType: 'rewards_member', entityId: f.member, vars: { synthetic: true } }] });
  const enqueue = async (f: Fixture, token: string, db: SqlClient = runtime, input = args(f)): Promise<Enqueue> => (await db.query(
    'SELECT accqui_runtime.messaging_return_reminder_enqueue($1,$2,$3,$4) AS result',
    [f.key, token, JSON.stringify(input), f.scheduled])).rows[0].result;
  const refuse = async (f: Fixture, token: string, db: SqlClient = runtime) => db.query(
    'SELECT accqui_runtime.messaging_return_reminder_refuse($1,$2) AS result', [f.key, token]);
  const tokenFor = async (f: Fixture, db: SqlClient = runtime) => {
    const result = await claim(f, db);
    assert.equal(result.status, 'claimed');
    assert.ok('token' in result);
    return result.token;
  };
  const queued = async (f: Fixture) => {
    const result = await enqueue(f, await tokenFor(f));
    assert.equal(result.status, 'queued');
    assert.ok('batchId' in result);
    return result;
  };
  const state = async (f: Fixture) => (await migrator.query(
    'SELECT status,claim_token,batch_id FROM accqui_runtime.return_reminder_claims WHERE due_key=$1', [f.key])).rows;
  const outbox = async (batch: string) => (await migrator.query(
    'SELECT id,batch_id,status,template_key,to_email,vars,entity_type,entity_id FROM public.email_outbox WHERE batch_id=$1', [batch])).rows;
  const functionSnapshot = async () => (await migrator.query(`SELECT oid::text, proname, pg_get_functiondef(oid) AS definition,
    proacl::text FROM pg_proc WHERE pronamespace='accqui_runtime'::regnamespace
    AND proname NOT LIKE 'messaging_return_reminder_%' ORDER BY oid`)).rows;
  const noMigration = async () => {
    assert.equal((await migrator.query("SELECT to_regclass('accqui_runtime.return_reminder_claims') AS name")).rows[0].name, null);
    assert.equal((await migrator.query("SELECT count(*)::integer AS count FROM accqui_runtime.schema_migrations WHERE migration_key='messaging/005_return_reminder_claims'")).rows[0].count, 0);
    assert.equal((await migrator.query("SELECT count(*)::integer AS count FROM pg_proc WHERE pronamespace='accqui_runtime'::regnamespace AND proname LIKE 'messaging_return_reminder_%'")).rows[0].count, 0);
  };
  const acceptance = async () => {
    const counts = async () => (await migrator.query(`SELECT
      (SELECT count(*) FROM public.email_outbox)::integer AS outbox,
      (SELECT count(*) FROM public.email_sends)::integer AS sends,
      (SELECT count(*) FROM public.notifications)::integer AS notifications,
      (SELECT count(*) FROM public.email_suppressions)::integer AS suppressions`)).rows;
    const before = await counts();
    await migrator.query(await sql('002_messaging_acceptance.sql'));
    assert.deepEqual(await counts(), before);
  };

  before(async () => {
    pg = createRequire(import.meta.url)('pg') as typeof import('pg');
    admin = new pg.Client(config('postgres')); await admin.connect();
    const initial = (await admin.query("SELECT current_database() AS database, to_regnamespace('accqui_runtime') AS schema, current_setting('server_version_num')::integer AS version")).rows[0];
    assert.equal(initial.database, 'accqui_platform'); assert.equal(initial.schema, null);
    assert.ok(initial.version >= 170000 && initial.version < 180000);
    console.log(`Isolated PostgreSQL server_version_num=${initial.version}; fresh accqui_runtime namespace.`);
    for (const role of [migrationRole, ...runtimeRoles, outsiderRole]) {
      await admin.query(`CREATE ROLE "${role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
    }
    await admin.query(`GRANT CREATE ON SCHEMA public TO "${migrationRole}"; CREATE SCHEMA accqui_runtime AUTHORIZATION "${migrationRole}"`);
    migrator = new pg.Client(config(migrationRole)); await migrator.connect();
    // Minimal local platform bootstrap fixture, not a change to another migration.
    await migrator.query('CREATE TABLE accqui_runtime.schema_migrations (migration_key text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    await migrator.query(await sql('001_messaging_runtime.sql'));
    await migrator.query(await sql('003_staging_runtime_acl_repair.sql'));
    await assert.rejects(migrator.query(await sql('005_return_reminder_claims.sql')), errorCode('42501'));
    await migrator.query('ROLLBACK'); await noMigration();
    await migrator.query(await sql('004_marketing_suppression.sql'));
    runtime = new pg.Pool({ ...config(runtimeRoles[0]), max: 12 });
    outsider = new pg.Client(config(outsiderRole)); await outsider.connect();
    prod = new pg.Client(config(runtimeRoles[1])); await prod.connect();
    baselineFunctions = await functionSnapshot();
  });
  after(async () => {
    for (const db of [runtime, prod, outsider, migrator, admin]) await db?.end();
  });

  it('accepts 001/003/004, rolls back 002, rejects missing 004 and rolls back the entire 005', async () => {
    await noMigration();
    await acceptance();
    const source = await sql('005_return_reminder_claims.sql');
    assert.match(source, /COMMIT;\s*$/);
    await migrator.query(source.replace(/COMMIT;\s*$/, 'ROLLBACK;'));
    await noMigration();
    assert.deepEqual(await functionSnapshot(), baselineFunctions);
  });
  it('denies wrong actor / SET ROLE and commits only its own migration after 004', async () => {
    const source = await sql('005_return_reminder_claims.sql');
    await assert.rejects(admin.query(source), errorCode('42501')); await admin.query('ROLLBACK');
    await admin.query(`SET ROLE "${migrationRole}"`);
    try { await assert.rejects(admin.query(source), errorCode('42501')); await admin.query('ROLLBACK'); }
    finally { await admin.query('RESET ROLE'); }
    await noMigration();
    await migrator.query(source);
    assert.deepEqual((await migrator.query('SELECT migration_key FROM accqui_runtime.schema_migrations ORDER BY migration_key')).rows.map((row) => row.migration_key),
      ['messaging/001_messaging_runtime', 'messaging/004_marketing_suppression', 'messaging/005_return_reminder_claims']);
    assert.deepEqual(await functionSnapshot(), baselineFunctions);
    await acceptance();
  });
  it('rejects duplicate application atomically without changing existing functions/grants', async () => {
    await assert.rejects(migrator.query(await sql('005_return_reminder_claims.sql')), errorCode('42P07'));
    await migrator.query('ROLLBACK');
    assert.deepEqual(await functionSnapshot(), baselineFunctions);
    assert.equal((await migrator.query('SELECT count(*)::integer AS count FROM accqui_runtime.return_reminder_claims')).rows[0].count, 0);
  });
  it('grants exactly execute-only admission to non-superuser staging/production runtimes', async () => {
    for (const role of runtimeRoles) {
      const flags = (await admin.query('SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=$1', [role])).rows[0];
      assert.deepEqual(flags, { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
      for (const signature of signatures) {
        assert.equal((await admin.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') AS allowed', [role, signature])).rows[0].allowed, true);
      }
      for (const table of ['accqui_runtime.return_reminder_claims', 'public.email_outbox', 'public.email_sends']) {
        assert.equal((await admin.query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS allowed", [role, table])).rows[0].allowed, false);
      }
    }
    const f = fixture();
    await refuse(f, await tokenFor(f, prod), prod);
  });
  it('denies actual runtime direct reads/writes, private helpers and outsider function execution', async () => {
    await admin.query(`GRANT USAGE ON SCHEMA accqui_runtime TO "${outsiderRole}"`);
    for (const query of ['SELECT * FROM accqui_runtime.return_reminder_claims',
      "UPDATE accqui_runtime.return_reminder_claims SET status='refused'", 'DELETE FROM accqui_runtime.return_reminder_claims',
      'TRUNCATE accqui_runtime.return_reminder_claims', 'SELECT * FROM public.email_outbox',
      "SELECT accqui_runtime.marketing_normalized_email('bypass@example.test')"]) {
      await assert.rejects(runtime.query(query), errorCode('42501'));
    }
    await assert.rejects(claim(fixture(), outsider), errorCode('42501'));
    await assert.rejects(enqueue(fixture(), randomUUID(), outsider), errorCode('42501'));
    await assert.rejects(refuse(fixture(), randomUUID(), outsider), errorCode('42501'));
    for (const signature of signatures) {
      const acl = (await admin.query(`SELECT acl.grantee FROM pg_proc AS p,
        LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS acl
        WHERE p.oid=$1::regprocedure AND acl.privilege_type='EXECUTE' AND acl.grantee=0`, [signature])).rows;
      assert.equal(acl.length, 0);
    }
  });
  it('forces owner-only RLS and proves row hiding/write denial even with temporary table grants', async () => {
    const f = fixture(); await tokenFor(f);
    assert.deepEqual((await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='accqui_runtime.return_reminder_claims'::regclass")).rows[0],
      { relrowsecurity: true, relforcerowsecurity: true });
    assert.equal((await migrator.query('SELECT count(*)::integer AS count FROM accqui_runtime.return_reminder_claims WHERE due_key=$1', [f.key])).rows[0].count, 1);
    for (const role of [outsiderRole, runtimeRoles[0]]) {
      await admin.query('BEGIN');
      try {
        await admin.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON accqui_runtime.return_reminder_claims TO "${role}"; SET LOCAL ROLE "${role}"`);
        assert.equal((await admin.query('SELECT count(*)::integer AS count FROM accqui_runtime.return_reminder_claims')).rows[0].count, 0);
        assert.equal((await admin.query("UPDATE accqui_runtime.return_reminder_claims SET status='refused'")).rowCount, 0);
        await assert.rejects(admin.query(`INSERT INTO accqui_runtime.return_reminder_claims
          (due_key,fingerprint,member_id,contact_digest,status,expires_at,limits) VALUES ($1,$2,$3,$4,'claimed',$5,$6)`,
        [digest(randomUUID()), f.fingerprint, f.member, f.contact, f.expires, JSON.stringify(f.limits)]), errorCode('42501'));
      } finally { await admin.query('ROLLBACK'); }
    }
    assert.equal((await state(f))[0].status, 'claimed');
    await assert.rejects(runtime.query('SELECT * FROM accqui_runtime.return_reminder_claims'), errorCode('42501'));
    for (const signature of signatures) {
      const fn = (await admin.query('SELECT prosecdef,proconfig,pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid=$1::regprocedure', [signature])).rows[0];
      assert.deepEqual(fn, { prosecdef: true, proconfig: ['search_path=""'], owner: migrationRole });
    }
  });
  it('refuses malformed/past/missing-limit inputs without creating claims', async () => {
    const f = fixture();
    await assert.rejects(claim({ ...f, key: 'invalid' }), errorCode('22023'));
    for (const limits of [{}, { ...f.limits, memberWindowMillis: 0 }, { ...f.limits, maxPerContact: -1 },
      { ...f.limits, maxPerMember: '10' }, { ...f.limits, extra: 1 }]) {
      await assert.rejects(runtime.query('SELECT accqui_runtime.messaging_return_reminder_claim($1,$2,$3,$4,$5,$6)',
        [f.key, f.fingerprint, f.member, f.contact, f.expires, JSON.stringify(limits)]), errorCode('22023'));
    }
    assert.deepEqual(await claim({ ...f, expires: new Date(Date.now() - 1_000).toISOString() }), { status: 'refused', code: 'reminder_expired' });
    assert.deepEqual(await claim({ ...f, limits: { ...f.limits, maxPerMember: 0 } }), { status: 'refused', code: 'reminder_cap_reached' });
    assert.deepEqual(await state(f), []);
  });
  it('serializes eight simultaneous same-occurrence claims, preserving one token and row', async () => {
    const f = fixture();
    const results = await Promise.all(Array.from({ length: 8 }, () => claim(f)));
    assert.equal(results.filter((r) => r.status === 'claimed').length, 1);
    assert.equal(results.filter((r) => r.status === 'busy').length, 7);
    assert.equal((await state(f)).length, 1);
    const changed = { ...f, fingerprint: digest(randomUUID()) };
    assert.deepEqual(await claim(changed), { status: 'refused', code: 'reminder_claim_conflict' });
  });
  it('serializes distinct occurrences on a capped member, even with distinct contacts', async () => {
    const member = randomUUID();
    const fixtures = Array.from({ length: 8 }, () => fixture({ member,
      limits: { minContactGapMillis: 0, memberWindowMillis: 60_000, maxPerMember: 1, contactWindowMillis: 60_000, maxPerContact: 10 } }));
    const results = await Promise.all(fixtures.map((f) => claim(f)));
    assert.equal(results.filter((r) => r.status === 'claimed').length, 1);
    assert.equal(results.filter((r) => r.status === 'refused' && r.code === 'reminder_cap_reached').length, 7);
  });
  it('serializes distinct members sharing the exact current contact', async () => {
    const contact = fixture();
    const fixtures = Array.from({ length: 8 }, () => fixture({ email: contact.email, contact: contact.contact }));
    const results = await Promise.all(fixtures.map((f) => claim(f)));
    assert.equal(results.filter((r) => r.status === 'claimed').length, 1);
    assert.equal(results.filter((r) => r.status === 'refused' && r.code === 'reminder_cap_reached').length, 7);
  });
  it('observes genuine concurrent advisory-lock waiters before releasing a capped claim race', async () => {
    const member = randomUUID();
    const fixtures = Array.from({ length: 4 }, () => fixture({ member,
      limits: { minContactGapMillis: 0, memberWindowMillis: 60_000, maxPerMember: 1, contactWindowMillis: 60_000, maxPerContact: 10 } }));
    await migrator.query('BEGIN');
    await migrator.query('SELECT pg_advisory_xact_lock(61006,hashtext($1))', [member]);
    const pending = Promise.all(fixtures.map((f) => claim(f)));
    try {
      let waiters = 0;
      for (let attempt = 0; attempt < 100; attempt++) {
        waiters = (await admin.query("SELECT count(*)::integer AS count FROM pg_locks WHERE locktype='advisory' AND classid=61006 AND NOT granted")).rows[0].count;
        if (waiters === fixtures.length) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(waiters, 4, 'All separate runtime transactions must overlap on the advisory lock.');
    } finally { await migrator.query('ROLLBACK'); }
    const results = await pending;
    assert.equal(results.filter((r) => r.status === 'claimed').length, 1);
    assert.equal(results.filter((r) => r.status === 'refused' && r.code === 'reminder_cap_reached').length, 3);
  });
  it('retains aged unsettled reservations and never steals a lost claim response', async () => {
    const f = fixture(); await tokenFor(f);
    await migrator.query("UPDATE accqui_runtime.return_reminder_claims SET reserved_at=clock_timestamp()-interval '2 days' WHERE due_key=$1", [f.key]);
    assert.deepEqual(await claim(f), { status: 'busy' });
    assert.deepEqual(await claim(fixture({ email: f.email, contact: f.contact })), { status: 'refused', code: 'reminder_cap_reached' });
    assert.deepEqual(await claim(fixture({ member: f.member, limits: { ...f.limits, maxPerMember: 1 } })), { status: 'refused', code: 'reminder_cap_reached' });
  });
  it('enforces queued contact frequency and queued member/contact window caps', async () => {
    const frequency = fixture(); await queued(frequency);
    assert.deepEqual(await claim(fixture({ email: frequency.email, contact: frequency.contact,
      limits: { ...frequency.limits, minContactGapMillis: 60_000 } })), { status: 'refused', code: 'reminder_cap_reached' });
    const member = fixture(); await queued(member);
    assert.deepEqual(await claim(fixture({ member: member.member, limits: { ...member.limits, maxPerMember: 1 } })),
      { status: 'refused', code: 'reminder_cap_reached' });
    const contact = fixture(); await queued(contact);
    assert.deepEqual(await claim(fixture({ email: contact.email, contact: contact.contact, limits: { ...contact.limits, maxPerContact: 1 } })),
      { status: 'refused', code: 'reminder_cap_reached' });
    // Synthetic fixture aging, no wall-clock campaign wait or production purge.
    await migrator.query("UPDATE accqui_runtime.return_reminder_claims SET reserved_at=clock_timestamp()-interval '2 minutes' WHERE due_key=$1", [contact.key]);
    assert.equal((await claim(fixture({ email: contact.email, contact: contact.contact, limits: { ...contact.limits, maxPerContact: 1 } }))).status, 'claimed');
  });
  it('makes parallel enqueue token consumption atomic with exactly one existing outbox row', async () => {
    const f = fixture(); const token = await tokenFor(f);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => enqueue(f, token)));
    const successes = results.filter((r) => r.status === 'fulfilled');
    assert.equal(successes.length, 1);
    for (const result of results) if (result.status === 'rejected') assert.ok(errorCode('42501')(result.reason));
    const replay = await claim(f); assert.equal(replay.status, 'queued'); assert.ok('batchId' in replay);
    const rows = await outbox(replay.batchId); assert.equal(rows.length, 1);
    assert.equal(rows[0].template_key, 'rewards-promotion-v1'); assert.equal(rows[0].entity_id, f.member);
    assert.equal(rows[0].entity_type, 'rewards_member'); assert.deepEqual(rows[0].vars, { synthetic: true });
    assert.equal((await state(f))[0].status, 'queued');
  });
  it('blocks a parallel capped claim while enqueue is uncommitted, then retains the queued cap', async () => {
    const f = fixture({ limits: { minContactGapMillis: 0, memberWindowMillis: 60_000, maxPerMember: 1, contactWindowMillis: 60_000, maxPerContact: 1 } });
    const token = await tokenFor(f); const db = await runtime.connect();
    try {
      await db.query('BEGIN'); await enqueue(f, token, db);
      assert.deepEqual(await claim(fixture({ email: f.email, contact: f.contact, limits: f.limits })), { status: 'refused', code: 'reminder_cap_reached' });
      assert.deepEqual(await claim(fixture({ member: f.member, limits: f.limits })), { status: 'refused', code: 'reminder_cap_reached' });
      await db.query('COMMIT');
    } finally { await db.query('ROLLBACK'); db.release(); }
    assert.deepEqual(await claim(fixture({ member: f.member, limits: f.limits })), { status: 'refused', code: 'reminder_cap_reached' });
  });
  it('rolls back a new claim and allows one subsequent committed reservation', async () => {
    const f = fixture(); const db = await runtime.connect();
    try { await db.query('BEGIN'); await tokenFor(f, db); await db.query('ROLLBACK'); }
    finally { db.release(); }
    assert.deepEqual(await state(f), []);
    assert.equal((await claim(f)).status, 'claimed');
  });
  it('rolls back enqueue plus settlement together; replay commits only one row', async () => {
    const f = fixture(); const token = await tokenFor(f); const db = await runtime.connect();
    let batch: string;
    try {
      await db.query('BEGIN'); const result = await enqueue(f, token, db); assert.ok('batchId' in result); batch = result.batchId;
      await db.query('ROLLBACK');
    } finally { db.release(); }
    assert.equal((await state(f))[0].status, 'claimed'); assert.equal((await outbox(batch)).length, 0);
    const result = await enqueue(f, token); assert.ok('batchId' in result); assert.equal(result.batchId, batch);
    assert.equal((await outbox(batch)).length, 1);
  });
  it('closing an uncommitted connection rolls back enqueue and settlement, unlike a lost committed response', async () => {
    const f = fixture(); const token = await tokenFor(f); const db = new pg.Client(config(runtimeRoles[0])); await db.connect();
    let batch: string;
    try {
      await db.query('BEGIN'); const result = await enqueue(f, token, db); assert.ok('batchId' in result); batch = result.batchId;
      // Actual connection close without COMMIT/ROLLBACK; server must abort it.
    } finally { await db.end(); }
    assert.equal((await state(f))[0].status, 'claimed'); assert.equal((await outbox(batch)).length, 0);
    const result = await enqueue(f, token); assert.ok('batchId' in result); assert.equal(result.batchId, batch);
    assert.equal((await outbox(batch)).length, 1);
  });
  it('aborts the entire failed enqueue transaction without spending token or inserting a batch', async () => {
    const f = fixture(); const token = await tokenFor(f); const db = await runtime.connect();
    try {
      await db.query('BEGIN');
      await assert.rejects(enqueue(f, token, db, { ...args(f), templateKey: 'account-security' }), errorCode('22023'));
      await db.query('ROLLBACK');
    } finally { db.release(); }
    assert.equal((await state(f))[0].status, 'claimed');
    assert.equal((await outbox((await state(f))[0].batch_id)).length, 0);
    assert.equal((await enqueue(f, token)).status, 'queued');
  });
  it('rejects wrong token/contact/member/multi-recipient and leaves the claim unspent', async () => {
    const f = fixture(); const token = await tokenFor(f);
    await assert.rejects(enqueue(f, randomUUID()), errorCode('42501'));
    const different = args(f); different.recipients[0].entityId = randomUUID();
    await assert.rejects(enqueue(f, token, runtime, different), errorCode('42501'));
    const contact = args(f); contact.recipients[0].to = 'different@example.test';
    await assert.rejects(enqueue(f, token, runtime, contact), errorCode('42501'));
    const multiple = args(f); multiple.recipients.push({ ...multiple.recipients[0] });
    await assert.rejects(enqueue(f, token, runtime, multiple), errorCode('22023'));
    assert.equal((await state(f))[0].status, 'claimed');
    assert.equal((await outbox((await state(f))[0].batch_id)).length, 0);
  });
  it('recovers committed-but-discarded enqueue response using the original durable batch/row', async () => {
    const f = fixture(); const token = await tokenFor(f); const db = new pg.Client(config(runtimeRoles[0])); await db.connect();
    try {
      await db.query('BEGIN');
      await enqueue(f, token, db); // Intentionally discard the response, not a fake database commit.
      await db.query('COMMIT');
    } finally { await db.end(); }
    const reconnect = new pg.Client(config(runtimeRoles[0])); await reconnect.connect();
    try {
      const replay = await claim(f, reconnect); assert.equal(replay.status, 'queued'); assert.ok('batchId' in replay);
      const rows = await outbox(replay.batchId); assert.equal(rows.length, 1);
      for (let i = 0; i < 3; i++) assert.deepEqual(await claim(f, reconnect), replay);
      await assert.rejects(enqueue(f, token, reconnect), errorCode('42501'));
      assert.deepEqual(await outbox(replay.batchId), rows);
    } finally { await reconnect.end(); }
  });
  it('refusal is token-bound, rollback-safe, terminal on replay and releases known unused caps', async () => {
    const f = fixture(); const token = await tokenFor(f);
    await assert.rejects(refuse(f, randomUUID()), errorCode('42501'));
    const db = await runtime.connect();
    try { await db.query('BEGIN'); await refuse(f, token, db); await db.query('ROLLBACK'); }
    finally { db.release(); }
    assert.deepEqual(await claim(f), { status: 'busy' });
    await refuse(f, token);
    assert.deepEqual(await claim(f), { status: 'refused', code: 'reminder_revoked' });
    await assert.rejects(enqueue(f, token), errorCode('42501'));
    assert.equal((await claim(fixture({ email: f.email, contact: f.contact }))).status, 'claimed');
  });
  it('atomically refuses current marketing suppression without changing essential suppression', async () => {
    const f = fixture(); const token = await tokenFor(f);
    await runtime.query('SELECT * FROM accqui_runtime.messaging_suppress_marketing_email($1)', [f.email]);
    assert.deepEqual(await enqueue(f, token), { status: 'refused', code: 'reminder_suppressed' });
    assert.equal((await state(f))[0].status, 'refused');
    assert.equal((await outbox((await state(f))[0].batch_id)).length, 0);
    assert.equal((await runtime.query('SELECT accqui_runtime.messaging_is_suppressed($1) AS blocked', [f.email])).rows[0].blocked, false);
    assert.deepEqual(await claim(f), { status: 'refused', code: 'reminder_revoked' });
  });
  it('honors legacy marketing opt-out and hard/unknown suppressions without adding a provider', async () => {
    for (const reason of ['unsubscribe', 'hard_bounce', 'unknown']) {
      const f = fixture(); const token = await tokenFor(f);
      await runtime.query('SELECT accqui_runtime.messaging_suppress_email($1,$2,$3)', [f.email, reason, 'synthetic-local']);
      assert.deepEqual(await enqueue(f, token), { status: 'refused', code: 'reminder_suppressed' });
      assert.equal((await runtime.query('SELECT accqui_runtime.messaging_is_suppressed($1) AS blocked', [f.email])).rows[0].blocked, reason !== 'unsubscribe');
    }
  });
  it('refuses at exact expiry boundary and when a claim expires before enqueue', async () => {
    const f = fixture(); const token = await tokenFor(f);
    assert.deepEqual(await enqueue({ ...f, scheduled: f.expires }, token), { status: 'refused', code: 'reminder_expired' });
    const expired = fixture(); const token2 = await tokenFor(expired);
    await migrator.query("UPDATE accqui_runtime.return_reminder_claims SET expires_at=clock_timestamp()-interval '1 millisecond' WHERE due_key=$1", [expired.key]);
    assert.deepEqual(await enqueue(expired, token2), { status: 'refused', code: 'reminder_expired' });
    assert.equal((await outbox((await state(expired))[0].batch_id)).length, 0);
  });
  it('cancels only queued batches, preserves conservative cap counts and forbids replay resend', async () => {
    const f = fixture(); const result = await queued(f);
    assert.equal((await runtime.query('SELECT accqui_runtime.messaging_cancel_batch($1) AS count', [result.batchId])).rows[0].count, 1);
    assert.deepEqual(await claim(f), { status: 'refused', code: 'reminder_cancelled' });
    assert.equal((await runtime.query('SELECT accqui_runtime.messaging_cancel_batch($1) AS count', [result.batchId])).rows[0].count, 0);
    assert.equal((await outbox(result.batchId))[0].status, 'cancelled');
    assert.deepEqual(await claim(fixture({ member: f.member, limits: { ...f.limits, maxPerMember: 1 } })), { status: 'refused', code: 'reminder_cap_reached' });
  });
  it('shows cancellation cannot revoke a dispatcher-claimed row: dispatch recheck is still pending', async () => {
    const f = fixture({ scheduled: new Date(Date.now() - 1_000).toISOString() }); const result = await queued(f);
    // The existing enqueue clamps past times to the DB's microsecond clock.
    // Use that same DB clock; host/VM clock skew must not fake a not-yet-due row.
    const rows = (await runtime.query("SELECT * FROM accqui_runtime.messaging_claim_due(clock_timestamp(),clock_timestamp()-interval '1 minute',100)")).rows;
    const outboxRow = (await outbox(result.batchId))[0];
    assert.ok(rows.some((row) => row.id === outboxRow.id)); assert.equal(outboxRow.status, 'sending');
    assert.equal((await runtime.query('SELECT accqui_runtime.messaging_cancel_batch($1) AS count', [result.batchId])).rows[0].count, 0);
    assert.deepEqual(await claim(f), result); // Original queue admission, NOT accepted/delivered.
    assert.equal((await runtime.query('SELECT accqui_runtime.messaging_update_outbox($1,$2,0,NULL,NULL,NULL) AS changed',
      [outboxRow.id, 'failed'])).rows[0].changed, true);
    assert.deepEqual(await claim(f), { status: 'reconciliation_required' });
    assert.equal((await outbox(result.batchId)).length, 1);
  });
  it('missing durable outbox evidence requires reconciliation rather than a replacement batch', async () => {
    const f = fixture(); const result = await queued(f);
    // Only this synthetic isolated fixture is removed, to model lost evidence.
    await migrator.query('DELETE FROM public.email_outbox WHERE batch_id=$1', [result.batchId]);
    assert.deepEqual(await claim(f), { status: 'reconciliation_required' });
    await assert.rejects(enqueue(f, (await state(f))[0].claim_token), errorCode('42501'));
    assert.equal((await outbox(result.batchId)).length, 0);
  });
  it('preserves essential messaging/notifications acceptance and creates no send records', async () => {
    assert.deepEqual(await functionSnapshot(), baselineFunctions);
    assert.equal((await migrator.query('SELECT count(*)::integer AS count FROM public.email_sends')).rows[0].count, 0);
    // Existing 002's fake acceptance record is rollback-only, not provider proof.
    await acceptance();
    assert.equal((await migrator.query('SELECT count(*)::integer AS count FROM public.email_sends')).rows[0].count, 0);
  });
});
