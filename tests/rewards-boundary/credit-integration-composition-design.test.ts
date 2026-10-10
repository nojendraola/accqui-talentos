/** Executable PORT DESIGN, not a runtime composer or genuine auth acceptance.
 * Existing credential/session/private-transport helpers run unchanged. Only
 * cookies, Firebase SDK responses, mapping/lease ports and HTTP are doubles.
 * Main's proposed shared-auth projection remains unapplied. Synthetic SDK
 * values below have no signatures/authority and never leave this test process. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { CreditSelectionLease, TrustedCreditSelectionPort, VerifiedCreditSession } from './fixtures/trusted-selection-ports';
const sdk = vi.hoisted(() => ({ cookies: vi.fn(), cookie: vi.fn(), tenantAuth: vi.fn(), verifySessionCookie: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: sdk.cookies }));
vi.mock('@/lib/auth/identity-platform-admin', () => ({ identityPlatformTenantAuth: sdk.tenantAuth }));
import { identityPlatformSessionConfig } from '@/lib/auth/identity-platform-config';
import { verifyIdentityPlatformSession } from '@/lib/auth/identity-platform-session';
import { rewardsApiBearerCredential } from '@/lib/rewards/api-credential';
import { createRewardsApiFetch } from '@/lib/rewards/private-api-transport';
import { createCreditHttpTransport, type StaffScope } from '@/lib/rewards/credit-integration/http-transport';
import { decodeStatusEnvelope } from '@/lib/rewards/credit-integration/http-response';

const origin = 'https://fixture-api-123456789.europe-west2.run.app';
const userId = 'fixture-verified-staff';
const cookie = 'TEST_ONLY_OPAQUE_SESSION_FROM_COOKIE_DOUBLE';
const scope = { scopeKey: 'fixture-account-session-branch-generation-1', branchId: 'branch-1' };
const operation = { checkoutId: 'checkout-1', expectedPriceRevision: 'a'.repeat(64), idempotencyKey: 'same-operation', fingerprint: 'local-only' };
const quote = { checkoutId: 'checkout-1', branchId: 'branch-1', offerVersionId: 'offer-1', priceRevision: 'a'.repeat(64),
  purchaseTotalPence: 2000, eligibleSubtotalPence: 2000, excludedSubtotalPence: 0, savingPence: 200,
  creditRequiredPence: 200, payablePence: 1800, expiresAt: '2026-10-10T12:01:00.000Z', requiresCustomerConsent: false, state: 'reserved' };
const snapshot = () => Response.json({ quote, receipt: null, correction: null });
function iamFixture(audience = origin) {
  // Same SDK-boundary convention as rewards-private-api-transport.test.ts.
  // This is deliberately NOT a signed or usable credential.
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud: audience, iss: 'https://accounts.google.com', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.TEST_ONLY_SIGNATURE`;
}
const forbiddenLiveFetch = vi.fn(() => { throw new Error('Unexpected non-injected fetch'); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', forbiddenLiveFetch);
  vi.stubEnv('ACCQUI_PRODUCT_SURFACE', 'rewards');
  vi.stubEnv('ACCQUI_IDENTITY_PLATFORM_SERVER_SESSIONS_ENABLED', 'true');
  vi.stubEnv('ACCQUI_REWARDS_IDENTITY_PLATFORM_PROJECT_ID', 'fixture-project');
  vi.stubEnv('ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID', 'fixture-tenant');
  vi.stubEnv('ACCQUI_REWARDS_IDENTITY_PLATFORM_SESSION_ORIGIN', 'https://fixture-web.example.test');
  sdk.cookies.mockResolvedValue({ get: sdk.cookie });
  sdk.cookie.mockReturnValue({ value: cookie });
  sdk.tenantAuth.mockReturnValue({ verifySessionCookie: sdk.verifySessionCookie });
  sdk.verifySessionCookie.mockResolvedValue({ uid: userId, firebase: { tenant: 'fixture-tenant' } });
});

// Exact backend design types, copied without modification from cea6f08a4347f9fd351db4f1f3b3e32ba0b24dc3.
// This fixture demonstrates call ordering with injected authority, NOT a real
// revision store, selection carrier, browser lifecycle or production composer.
function lifecycleDesign() {
  const events: string[] = [];
  const session: VerifiedCreditSession = Object.freeze({ projectId: 'fixture-project', tenantId: 'fixture-tenant',
    subjectId: userId, sessionRef: 'fixture-session-reference', sessionGeneration: 'fixture-generation' });
  const abort = new AbortController(); let remoteCurrent = true; let disposed = false;
  const lease: CreditSelectionLease = {
    snapshot: Object.freeze({ ...session, selectionId: 'fixture-selection', selectionRevision: 'fixture-selection-revision',
      branchId: scope.branchId, assignmentId: 'fixture-assignment', assignmentRevision: 'fixture-assignment-revision',
      scopeKey: scope.scopeKey, creditRole: 'staff', authorityKind: 'partner_branch_assignment' }),
    signal: abort.signal, isCurrent: () => !disposed && !abort.signal.aborted,
    dispose: vi.fn(() => { disposed = true; abort.abort(); }),
  };
  const authority: TrustedCreditSelectionPort = {
    acquire: vi.fn(async () => { events.push('acquire'); return lease; }),
    assertCurrent: vi.fn(async (verified, selected) => {
      events.push('remote-check');
      if (!remoteCurrent || verified !== session || selected !== lease) throw new Error('fixture-authority-denied');
    }),
  };
  const iam = vi.fn(async () => { events.push('iam'); return iamFixture(); });
  const payload = vi.fn(async () => { events.push('parse'); return { quote, receipt: null, correction: null }; });
  const network = vi.fn<typeof fetch>(async () => {
    events.push('dispatch'); const response = snapshot(); response.json = payload; return response;
  });
  const publish = vi.fn();
  const privateTransport = createRewardsApiFetch({
    environment: () => ({ REWARDS_PRIVATE_API_TRANSPORT_ENABLED: 'true', REWARDS_API_BASE_URL: origin,
      REWARDS_PRIVATE_API_AUDIENCE: origin, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: origin }), tokenProvider: iam,
    fetcher: async (input, init) => {
      // Innermost injected fetcher runs after the real private helper awaits IAM.
      lease.signal.throwIfAborted();
      await authority.assertCurrent(session, lease);
      if (!lease.isCurrent()) throw new Error('fixture-local-invalidated');
      return network(input, init);
    },
  });
  async function run() {
    const selected = await authority.acquire(session, { selectionId: lease.snapshot.selectionId, expectedRevision: lease.snapshot.selectionRevision });
    try {
      const credential = await rewardsApiBearerCredential();
      const response = await privateTransport(`${origin}/v1/credit/checkouts/checkout-1/status`, {
        method: 'GET', headers: { Authorization: `Bearer ${credential}` }, signal: selected.signal,
      });
      const decoded = decodeStatusEnvelope(await response.json());
      await authority.assertCurrent(session, selected);
      if (!selected.isCurrent()) throw new Error('fixture-local-invalidated');
      events.push('publish'); publish(decoded);
    } finally { selected.dispose(); }
  }
  return { run, authority, session, lease, events, iam, payload, network, publish, abort,
    revokeRemotely() { remoteCurrent = false; } };
}

describe('shared v2 lease lifecycle design (injected authority only)', () => {
  it('pins the unmodified shared backend interfaces instead of inventing another shape', () => {
    const bytes = readFileSync('tests/rewards-boundary/fixtures/trusted-selection-ports.ts');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('0c78d1a30706b8cd539ee8a89d7f00b8fbd02261d98b338ded8f7b2823cc54f0');
  });
  it('checks immutable identity/lease after IAM and after decoding, then disposes', async () => {
    const h = lifecycleDesign(); await h.run();
    expect(h.events).toEqual(['acquire', 'iam', 'remote-check', 'dispatch', 'parse', 'remote-check', 'publish']);
    expect(h.authority.assertCurrent).toHaveBeenCalledTimes(2);
    for (const args of vi.mocked(h.authority.assertCurrent).mock.calls) expect(args).toEqual([h.session, h.lease]);
    expect(Object.isFrozen(h.lease.snapshot)).toBe(true); expect(h.publish).toHaveBeenCalledTimes(1);
    expect(h.lease.dispose).toHaveBeenCalledTimes(1); expect(h.lease.isCurrent()).toBe(false);
  });
  it('refuses dispatch when remote authorization changes during IAM even with a locally current lease', async () => {
    const h = lifecycleDesign(); h.iam.mockImplementationOnce(async () => { h.revokeRemotely(); return iamFixture(); });
    expect(h.lease.isCurrent()).toBe(true);
    await expect(h.run()).rejects.toThrow(); expect(h.network).not.toHaveBeenCalled(); expect(h.publish).not.toHaveBeenCalled();
    expect(h.authority.assertCurrent).toHaveBeenCalledTimes(1); expect(h.lease.dispose).toHaveBeenCalledTimes(1);
  });
  it('propagates lease abort during IAM and sends no downstream request', async () => {
    const h = lifecycleDesign(); h.iam.mockImplementationOnce(async () => { h.abort.abort(); return iamFixture(); });
    await expect(h.run()).rejects.toThrow(); expect(h.network).not.toHaveBeenCalled(); expect(h.publish).not.toHaveBeenCalled();
    expect(h.lease.dispose).toHaveBeenCalledTimes(1);
  });
  it('discards a fully parsed result when remote authority changed while parsing', async () => {
    const h = lifecycleDesign(); h.payload.mockImplementationOnce(async () => { h.revokeRemotely(); return { quote, receipt: null, correction: null }; });
    await expect(h.run()).rejects.toThrow(); expect(h.network).toHaveBeenCalledTimes(1);
    expect(h.authority.assertCurrent).toHaveBeenCalledTimes(2); expect(h.publish).not.toHaveBeenCalled();
    expect(h.lease.dispose).toHaveBeenCalledTimes(1);
  });
  it('discards an already-dispatched result on local abort without dispatching a replacement', async () => {
    const h = lifecycleDesign(); h.payload.mockImplementationOnce(async () => { h.abort.abort(); return { quote, receipt: null, correction: null }; });
    await expect(h.run()).rejects.toThrow(); expect(h.network).toHaveBeenCalledTimes(1); expect(h.publish).not.toHaveBeenCalled();
    expect(h.lease.dispose).toHaveBeenCalledTimes(1);
  });
  it('fails closed on unavailable remote validation', async () => {
    const h = lifecycleDesign(); vi.mocked(h.authority.assertCurrent).mockRejectedValue(new Error('fixture-authority-unavailable'));
    await expect(h.run()).rejects.toThrow(); expect(h.network).not.toHaveBeenCalled(); expect(h.publish).not.toHaveBeenCalled();
    expect(h.lease.dispose).toHaveBeenCalledTimes(1);
  });
});
afterEach(() => {
  expect(forbiddenLiveFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

function portDesign(enabled = true) {
  const mapping = vi.fn<(verified: { userId: string; credential: string }) => Promise<StaffScope | null>>(async () => ({ ...scope }));
  const lease = vi.fn(() => true);
  const iam = iamFixture(); const infrastructureCredential = vi.fn(async () => iam);
  const network = vi.fn<typeof fetch>(async () => snapshot());
  const environment = { REWARDS_PRIVATE_API_TRANSPORT_ENABLED: 'true', REWARDS_API_BASE_URL: origin,
    REWARDS_PRIVATE_API_AUDIENCE: origin, REWARDS_PRIVATE_API_ALLOWED_ORIGINS: origin };
  const privateTransport = createRewardsApiFetch({ environment: () => environment, tokenProvider: infrastructureCredential, fetcher: network });
  const transport: typeof fetch = async (input, init) => {
    if (typeof input !== 'string') throw new Error('Fixture expects canonical string URL');
    return privateTransport(input, init);
  };
  const port = createCreditHttpTransport({ enabled, baseUrl: origin, requestTimeoutMs: 1000, scope, fetch: transport,
    authentication: {
      async authenticate() {
        // Call existing helpers, not an invented credentials/claims parser.
        // Temporary second verification is test-only until main reviews a
        // single-call verified-session projection. No new runtime API exists.
        const credential = await rewardsApiBearerCredential();
        const config = identityPlatformSessionConfig(process.env);
        if (!config) return null;
        const identity = await verifyIdentityPlatformSession(credential, config);
        const selected = await mapping({ userId: identity.uid, credential });
        return selected ? { ...selected, authorization: `Bearer ${credential}` } : null;
      },
      isCurrent: lease,
    },
  });
  return { port, mapping, lease, network, infrastructureCredential, environment, iam };
}

describe('partner composer port design using existing identity and IAM helpers', () => {
  it('requires no credential, mapping, IAM or HTTP work while disabled', async () => {
    const h = portDesign(false);
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'unavailable' });
    expect(sdk.cookies).not.toHaveBeenCalled(); expect(sdk.verifySessionCookie).not.toHaveBeenCalled();
    expect(h.mapping).not.toHaveBeenCalled(); expect(h.infrastructureCredential).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it('uses tenant-verified UID and revocation-checked opaque session without browser identity claims', async () => {
    const h = portDesign(); await h.port.status({ checkoutId: 'checkout-1' });
    expect(sdk.tenantAuth).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'fixture-project', tenantId: 'fixture-tenant' }));
    for (const args of sdk.verifySessionCookie.mock.calls) expect(args).toEqual([cookie, true]);
    expect(h.mapping).toHaveBeenCalledExactlyOnceWith({ userId, credential: cookie });
    expect(sdk.cookie).toHaveBeenCalledWith(identityPlatformSessionConfig(process.env)!.sessionCookieName);
  });
  it('denies absent session before asking for branch mapping or infrastructure auth', async () => {
    const h = portDesign(); sdk.cookie.mockReturnValue(undefined);
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'auth_denied' });
    expect(sdk.verifySessionCookie).not.toHaveBeenCalled(); expect(h.mapping).not.toHaveBeenCalled();
    expect(h.infrastructureCredential).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it.each(['auth/session-cookie-revoked', 'auth/session-cookie-expired', 'auth/user-disabled'])('denies SDK verdict %s through the existing verifier', async code => {
    const h = portDesign(); sdk.verifySessionCookie.mockRejectedValue(Object.assign(new Error('PRIVATE_SDK_DIAGNOSTIC'), { code }));
    const error = await h.port.status({ checkoutId: 'checkout-1' }).catch(error => error);
    expect(error).toMatchObject({ kind: 'auth_denied' }); expect(error.message).not.toContain('PRIVATE');
    expect(h.mapping).not.toHaveBeenCalled(); expect(h.infrastructureCredential).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it('denies a verified cookie from the wrong tenant before branch mapping', async () => {
    const h = portDesign(); sdk.verifySessionCookie.mockResolvedValue({ uid: userId, firebase: { tenant: 'other-tenant' } });
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'auth_denied' });
    expect(h.mapping).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it('denies a missing credit branch mapping rather than using an arbitrary business/location', async () => {
    const h = portDesign(); h.mapping.mockResolvedValue(null);
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'auth_denied' });
    expect(h.mapping).toHaveBeenCalledTimes(1); expect(h.infrastructureCredential).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it.each([{ ...scope, branchId: 'other-branch' }, { ...scope, scopeKey: 'replacement-session-generation' }])('denies mismatched trusted scope %j', async mapped => {
    const h = portDesign(); h.mapping.mockResolvedValue(mapped);
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ code: 'staff_scope_changed' });
    expect(h.infrastructureCredential).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it('denies an already-stale lease before reading credentials', async () => {
    const h = portDesign(); h.lease.mockReturnValue(false);
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ code: 'staff_scope_changed' });
    expect(sdk.cookies).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it('denies revocation while branch lookup is pending before IAM or HTTP', async () => {
    const h = portDesign(); h.mapping.mockImplementationOnce(async () => { h.lease.mockReturnValue(false); return scope; });
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ code: 'staff_scope_changed' });
    expect(h.infrastructureCredential).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it('rechecks session revocation for a later status read', async () => {
    const h = portDesign(); await h.port.status({ checkoutId: 'checkout-1' });
    sdk.verifySessionCookie.mockRejectedValue(Object.assign(new Error('revoked'), { code: 'auth/session-cookie-revoked' }));
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'auth_denied' });
    expect(h.mapping).toHaveBeenCalledTimes(1); expect(h.infrastructureCredential).toHaveBeenCalledTimes(1); expect(h.network).toHaveBeenCalledTimes(1);
  });
  it('keeps user Authorization and independently scoped IAM authorization in separate headers', async () => {
    const h = portDesign(); await h.port.status({ checkoutId: 'checkout-1' });
    const [url, init] = h.network.mock.calls[0]; const headers = new Headers(init!.headers);
    expect(url).toBe(`${origin}/v1/credit/checkouts/checkout-1/status`);
    expect(headers.get('authorization')).toBe(`Bearer ${cookie}`);
    expect(headers.get('x-serverless-authorization')).toBe(`Bearer ${h.iam}`);
    expect(headers.get('authorization')).not.toBe(headers.get('x-serverless-authorization'));
    expect(h.infrastructureCredential).toHaveBeenCalledExactlyOnceWith(origin);
    expect(init).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit' });
    expect(init!.body).toBeUndefined(); expect(headers.has('idempotency-key')).toBe(false);
  });
  it('refuses missing private origin binding before requesting IAM or HTTP', async () => {
    const h = portDesign(); h.environment.REWARDS_PRIVATE_API_ALLOWED_ORIGINS = '';
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'uncertain' });
    expect(h.infrastructureCredential).not.toHaveBeenCalled(); expect(h.network).not.toHaveBeenCalled();
  });
  it('refuses an infrastructure credential for another audience without replacing the user header', async () => {
    const h = portDesign(); h.infrastructureCredential.mockResolvedValue(iamFixture('https://other-api-123456789.europe-west2.run.app'));
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ kind: 'uncertain' });
    expect(h.network).not.toHaveBeenCalled();
  });
  it('drops a response after lease revocation even when the request was already dispatched', async () => {
    const h = portDesign(); h.network.mockImplementationOnce(async () => { h.lease.mockReturnValue(false); return snapshot(); });
    await expect(h.port.status({ checkoutId: 'checkout-1' })).rejects.toMatchObject({ code: 'staff_scope_changed' });
    expect(h.network).toHaveBeenCalledTimes(1);
  });
  it('does not resubmit uncertain payment with either the original or a replacement key', async () => {
    const h = portDesign(); h.network.mockRejectedValue(new Error('PRIVATE_DOWNSTREAM_DIAGNOSTIC'));
    await expect(h.port.confirm(operation)).rejects.toMatchObject({ kind: 'uncertain' });
    for (const key of [operation.idempotencyKey, 'new-key']) await expect(h.port.confirm({ ...operation, idempotencyKey: key })).rejects.toMatchObject({ code: 'reconciliation_required' });
    expect(h.network).toHaveBeenCalledTimes(1); expect(h.infrastructureCredential).toHaveBeenCalledTimes(1);
    const sent = new Headers(h.network.mock.calls[0][1]!.headers);
    expect(sent.get('idempotency-key')).toBe(operation.idempotencyKey);
    expect(sent.get('authorization')).toBe(`Bearer ${cookie}`);
  });
  it('does not introduce the proposed production composer into source', () => {
    expect(existsSync('src/lib/rewards/credit-integration/server-composition.ts')).toBe(false);
  });
});
