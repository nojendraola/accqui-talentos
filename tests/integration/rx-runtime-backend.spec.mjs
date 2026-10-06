// Real imported backend seams; query/identity/provider ports are synthetic.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
let networkAttempts = 0;
const block = () => { networkAttempts++; throw new Error('Synthetic acceptance forbids network requests'); };
globalThis.fetch = block;
for (const [name, methods] of [['node:net', ['connect', 'createConnection']],
  ['node:http', ['request', 'get']], ['node:https', ['request', 'get']], ['node:tls', ['connect']]]) {
  const builtin = require(name);
  for (const method of methods) builtin[method] = block;
}
syncBuiltinESMExports();
after(() => assert.equal(networkAttempts, 0, 'No external/loopback request was attempted'));
const root = process.env.RX_ACCEPTANCE_BACKEND_ROOT;
assert.ok(root, 'Run via rx-runtime-acceptance.mjs with an explicit local backend root');
const load = path => import(pathToFileURL(join(root, 'backend/src', path)).href);
const { loadRewardsExtensionConfig, assertRewardsExecutionUnavailable } = await load('runtime/rewards-extension-config.ts');
const { composeRewardsExecutionPorts, composeRuntime } = await load('runtime/composition.ts');
const { createReferralExecutionConnection } = await load('referrals/referral-execution-factory.ts');
const { RenterClubRepository } = await load('club/renter-club-repository.ts');

test('actual default-off execution composition yields no optional providers', () => {
  const config = loadRewardsExtensionConfig({}, 'api', { gcpIdentity: true, lifecycle: false });
  assert.equal(config.rentChallenges, false);
  assert.equal(config.referralExecution ?? false, false);
  const ports = composeRewardsExecutionPorts(config);
  assert.deepEqual(ports, {});
  assert.ok(Object.isFrozen(ports));
});

test('actual evidence/referral startup refusal precedes missing artifacts, database and network', async () => {
  for (const flag of ['REWARDS_RENT_CHALLENGES_ENABLED', 'REWARDS_REFERRAL_EXECUTION_ENABLED']) {
    const env = { ACCQUI_ENV: 'development', GCP_PROJECT_ID: 'synthetic-only',
      ACCQUI_POLICY_PATH: '/missing/synthetic-policy.json', ACCQUI_PUBLIC_API_ORIGIN: 'https://synthetic.example.test',
      ACCQUI_MOBILE_CALLBACK: 'accqui://callback', MEMBER_TOMBSTONE_CURRENT_KEY_REF: 'env:SYNTHETIC_MISSING_KEY',
      INTERNAL_OIDC_AUDIENCE: 'https://synthetic.example.test',
      INTERNAL_ALLOWED_INVOKERS: 'synthetic@synthetic.iam.gserviceaccount.com',
      INTERNAL_SCHEDULER_SERVICE_ACCOUNT: 'synthetic@synthetic.iam.gserviceaccount.com', [flag]: 'true' };
    const config = loadRewardsExtensionConfig(env, 'api', { gcpIdentity: true, lifecycle: true });
    assert.throws(() => assertRewardsExecutionUnavailable(config), /not composed/);
    const original = process.env;
    try {
      process.env = env;
      await assert.rejects(composeRuntime('api'), /not composed/);
    } finally { process.env = original; }
  }
});

test('referral opt-in without reviewed authority cannot acquire a lease or manufacture readiness', async () => {
  let acquisitions = 0;
  for (const enabled of [undefined, false, true]) {
    const connection = await createReferralExecutionConnection({ enabled, campaignEnabled: true,
      acquireDatabase: async () => { acquisitions++; throw new Error('Unexpected lease acquisition'); } });
    assert.equal(connection.status, 'unavailable');
    assert.equal(connection.reason, enabled === true ? 'authority_unavailable' : 'disabled');
    assert.equal(connection.liveProviderReadiness, 'unverified');
    assert.equal(connection.activationPermitted, false);
    await connection.close();
  }
  assert.equal(acquisitions, 0);
});

const MEMBER = '11111111-1111-4111-8111-111111111111';
const OFFER = '22222222-2222-4222-8222-222222222222';
const PARTNER = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-10-06T12:00:00.000Z');

// Bounded double for the ordinary Club public quote -> activate seam. Unknown
// SQL throws; no direct repository internals or method substitutions are used.
function clubDatabase(verified = true) {
  const calls = [];
  let protectedMarker = false;
  let inserts = 0, committed = 0, rolledBack = 0;
  const terms = { id: OFFER, partner_id: PARTNER, partnerName: 'Synthetic business', title: 'Synthetic ordinary offer',
    description: 'Synthetic benefit', terms_and_conditions: 'Synthetic disclosed terms',
    valid_from: '2026-10-01', valid_to: '2026-10-31', type: 'discount', points_cost: null, status: 'active',
    voucher_validity_minutes: 10, redemption_limit_per_member: 2, max_redemptions: 100,
    funding_attestation_id: '44444444-4444-4444-8444-444444444444', fundingSource: 'partner' };
  const query = async (text, values = []) => {
    assert.ok(calls.length < 64, 'Bounded synthetic query budget');
    const sql = text.replace(/\s+/g, ' ').trim();
    calls.push({ sql, values });
    const result = rows => ({ rows, rowCount: rows.length });
    if (sql.startsWith('SELECT set_config') || sql.startsWith('SELECT pg_advisory_xact_lock')) return result([]);
    if (sql.startsWith('SELECT id FROM accqui.members')) {
      assert.deepEqual(values, [MEMBER]); return result([{ id: MEMBER }]);
    }
    if (sql.includes('AS verified')) return result([{ verified }]);
    if (/^SELECT partner_id(?:, loyalty_protected)? FROM accqui.offers/.test(sql)) {
      return result([{ partner_id: PARTNER, loyalty_protected: protectedMarker }]);
    }
    if (sql.startsWith('SELECT id FROM accqui.partners')) return result([{ id: PARTNER }]);
    if (sql.includes('to_jsonb(o)')) return result([{ terms, partner_status: 'active', consumer_visible: true }]);
    if (sql.startsWith('SELECT id FROM accqui.partner_locations')) return result([{ id: 'synthetic-location' }]);
    if (sql.includes('::text AS member_total')) return result([{ total: '0', member_total: '0' }]);
    if (sql.startsWith('SELECT * FROM accqui.renter_club_redemptions')) return result([]);
    if (sql.startsWith('INSERT INTO accqui.renter_club_redemptions')) {
      inserts++;
      return result([{ id: values[0], member_id: values[1], offer_id: values[2], partner_id: values[3],
        terms_snapshot: values[6], activation_request_digest: values[9], reference: values[10],
        activated_at: new Date(values[11]), live_until: new Date(values[12]), status: 'activated', spend_band: null }]);
    }
    assert.fail(`Unexpected query in bounded Club double: ${sql}`);
  };
  return { calls, get inserts() { return inserts; }, get committed() { return committed; }, get rolledBack() { return rolledBack; },
    setProtected: value => { protectedMarker = value; },
    database: { transaction: async work => {
      try { const value = await work({ query }); committed++; return value; }
      catch (error) { rolledBack++; throw error; }
    } } };
}

test('ordinary Club quote -> activation uses the existing zero-point path', async () => {
  const db = clubDatabase();
  const repository = new RenterClubRepository(db.database);
  const quote = await repository.quote(MEMBER, OFFER, NOW);
  assert.equal(quote.eligible, true);
  const receipt = await repository.activate({ memberId: MEMBER, offerId: OFFER, quoteToken: quote.quoteToken,
    idempotencyKey: 'synthetic-release-ordinary', requestId: 'synthetic-release-request', now: NOW });
  assert.equal(receipt.pointsCost, 0);
  assert.equal(receipt.status, 'activated');
  assert.equal(db.inserts, 1);
  assert.equal(db.rolledBack, 0);
  assert.equal(db.calls.some(call => /ledger_entries|member_point_balances/.test(call.sql)), false);
});

test('Club activation without verified rent refuses before the ordinary redemption insert', async () => {
  const db = clubDatabase(false);
  const repository = new RenterClubRepository(db.database);
  const quote = await repository.quote(MEMBER, OFFER, NOW);
  assert.equal(quote.eligible, false);
  await assert.rejects(repository.activate({ memberId: MEMBER, offerId: OFFER, quoteToken: quote.quoteToken,
    idempotencyKey: 'synthetic-release-refusal', requestId: 'synthetic-release-request', now: NOW }),
  { code: 'rent_verification_required' });
  assert.equal(db.inserts, 0);
  assert.equal(db.rolledBack, 1);
});

test('ordinary quote cannot bypass subsequent protected-offer activation, even with a loyalty key', async () => {
  const db = clubDatabase();
  const repository = new RenterClubRepository(db.database);
  const quote = await repository.quote(MEMBER, OFFER, NOW);
  db.setProtected(true);
  const start = db.calls.length;
  await assert.rejects(repository.activate({ memberId: MEMBER, offerId: OFFER, quoteToken: quote.quoteToken,
    idempotencyKey: 'merchant-loyalty:55555555-5555-4555-8555-555555555555',
    requestId: 'synthetic-release-protection', now: NOW }), { code: 'offer_unavailable' });
  assert.equal(db.inserts, 0);
  assert.equal(db.rolledBack, 1);
  assert.equal(db.calls.slice(start).some(call => call.sql.includes('renter_club_redemptions')), false,
    'Protection must be checked before even a redemption replay lookup');
});

test('missing protected marker after quote fails closed before activation/replay', async () => {
  const db = clubDatabase();
  const repository = new RenterClubRepository(db.database);
  const quote = await repository.quote(MEMBER, OFFER, NOW);
  db.setProtected(undefined);
  await assert.rejects(repository.activate({ memberId: MEMBER, offerId: OFFER, quoteToken: quote.quoteToken,
    idempotencyKey: 'synthetic-release-missing-marker', requestId: 'synthetic-release-request', now: NOW }),
  { code: 'offer_unavailable' });
  assert.equal(db.inserts, 0);
});
