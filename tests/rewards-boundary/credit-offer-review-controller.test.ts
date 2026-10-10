import { describe, expect, it, vi } from 'vitest';
import { OfferReviewController, decodeOfferReviewSnapshot } from '@/lib/rewards/credit-offer/review-controller';
import { CanonicalOfferReviewError, createCanonicalOfferReviewReadPort } from '@/lib/rewards/credit-offer/review-canonical-adapter';
import type { OfferReviewScope } from '@/lib/rewards/credit-offer/review-contract';

const north = { partnerId: 'partner-a', branchId: 'north', scopeKey: 'selection-1' };
const south = { partnerId: 'partner-b', branchId: 'south', scopeKey: 'selection-2' };
const snapshot = { partnerId: north.partnerId, branchId: north.branchId, versionId: 'version-7', versionRevision: 'revision-3', title: 'A local offer', benefitKind: 'ordinary', approvalStage: 'submitted' };
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function fixture(enabled = true, scope: OfferReviewScope = north) {
  const authority = { assertCurrent: vi.fn(async () => {}), isCurrent: vi.fn(() => true) };
  const readPort = { read: vi.fn<(scope: OfferReviewScope, versionId: string, signal: AbortSignal) => Promise<unknown>>(async () => snapshot) };
  const controller = new OfferReviewController({ scope, authority, readPort, enabled });
  return { authority, readPort, controller };
}

describe('unpublished ordinary offer review controller', () => {
  it('is disabled by default and makes no authority or read calls', async () => {
    const { authority, readPort, controller } = fixture(false);
    await controller.load('version-7');
    expect(controller.state).toEqual({ status: 'disabled' });
    expect(authority.assertCurrent).not.toHaveBeenCalled();
    expect(authority.isCurrent).not.toHaveBeenCalled();
    expect(readPort.read).not.toHaveBeenCalled();
  });

  it('loads only an explicitly selected version and rechecks authority before publishing', async () => {
    const response = deferred<unknown>();
    const { authority, readPort, controller } = fixture();
    readPort.read.mockImplementationOnce(() => response.promise);
    const states: string[] = [];
    controller.subscribe(state => states.push(state.status));
    const loading = controller.load('version-7');
    await vi.waitFor(() => expect(readPort.read).toHaveBeenCalledOnce());
    expect(controller.state).toEqual({ status: 'loading' });
    expect(readPort.read.mock.calls[0]?.[0]).toEqual(north);
    expect(readPort.read.mock.calls[0]?.[1]).toBe('version-7');
    response.resolve(snapshot);
    await loading;
    expect(states).toEqual(['loading', 'ready']);
    expect(controller.state).toEqual({ status: 'ready', snapshot });
    expect(authority.assertCurrent).toHaveBeenCalledTimes(2);
    expect(Object.isFrozen(controller.state.status === 'ready' && controller.state.snapshot)).toBe(true);
  });

  it('distinguishes authority denial from read unavailability', async () => {
    const denied = fixture();
    denied.authority.assertCurrent.mockRejectedValueOnce(new Error('not authorized'));
    await denied.controller.load('version-7');
    expect(denied.controller.state).toEqual({ status: 'denied' });
    expect(denied.readPort.read).not.toHaveBeenCalled();

    const withdrawn = fixture();
    withdrawn.authority.assertCurrent.mockResolvedValueOnce().mockRejectedValueOnce(new Error('withdrawn'));
    await withdrawn.controller.load('version-7');
    expect(withdrawn.controller.state).toEqual({ status: 'denied' });

    const unavailable = fixture();
    unavailable.readPort.read.mockRejectedValueOnce(new Error('offline'));
    await unavailable.controller.load('version-7');
    expect(unavailable.controller.state).toEqual({ status: 'unavailable' });
  });

  it('maps only canonical 401/403 failures to denial without displaying stale data', async () => {
    for (const code of ['unauthorized', 'review_forbidden'] as const) {
      const { controller, readPort } = fixture();
      await controller.load('version-7');
      expect(controller.state.status).toBe('ready');
      readPort.read.mockRejectedValueOnce(new CanonicalOfferReviewError(code));
      await controller.load('version-7');
      expect(controller.state).toEqual({ status: 'denied' });
    }
    for (const code of ['invalid_request', 'version_not_found', 'review_unavailable'] as const) {
      const { controller, readPort } = fixture();
      readPort.read.mockRejectedValueOnce(new CanonicalOfferReviewError(code));
      await controller.load('version-7');
      expect(controller.state).toEqual({ status: 'unavailable' });
    }
  });

  it('accepts the exact canonical adapter result and safely maps a later server denial', async () => {
    const authority = { assertCurrent: vi.fn(async () => {}), isCurrent: vi.fn(() => true) };
    const request = vi.fn()
      .mockResolvedValueOnce({ status: 200, body: { snapshot: {
        partnerId: north.partnerId, branchId: north.branchId, versionId: 'version-7',
        versionRevision: 'revision-3', title: 'A local offer', benefitKind: 'ordinary', proposalStage: 'submitted',
      } } })
      .mockResolvedValueOnce({ status: 403, body: {
        code: 'review_forbidden', message: 'Offer review could not be completed.',
      } });
    const readPort = createCanonicalOfferReviewReadPort({ enabled: true, request });
    const controller = new OfferReviewController({ scope: north, authority, readPort, enabled: true });
    await controller.load('version-7');
    expect(controller.state).toEqual({ status: 'ready', snapshot });
    await controller.load('version-7');
    expect(controller.state).toEqual({ status: 'denied' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(call => call[0])).toEqual(['version-7', 'version-7']);
  });

  it('rejects malformed, foreign, stale-version, and extended snapshots', async () => {
    const cases: unknown[] = [
      { ...snapshot, partnerId: 'another-partner' },
      { ...snapshot, branchId: 'another-branch' },
      { ...snapshot, versionId: 'version-8' },
      { ...snapshot, approvalStage: 'published' },
      { ...snapshot, benefitKind: 'welcome' },
      { ...snapshot, versionRevision: ' revision-3' },
      { ...snapshot, funding: 'partner-paid' },
      { ...snapshot, title: '' },
      Object.defineProperty({ ...snapshot }, 'title', { enumerable: true, get: () => { throw new Error('getter'); } }),
      Object.assign(Object.create({ inherited: true }), snapshot),
      null,
    ];
    for (const value of cases) {
      expect(decodeOfferReviewSnapshot(value, north, 'version-7')).toBeNull();
      const { controller, readPort } = fixture();
      readPort.read.mockResolvedValueOnce(value);
      await controller.load('version-7');
      expect(controller.state).toEqual({ status: 'unavailable' });
    }
    const { controller, readPort } = fixture();
    await controller.load('');
    expect(controller.state).toEqual({ status: 'unavailable' });
    expect(readPort.read).not.toHaveBeenCalled();
  });

  it('aborts and suppresses a late response after account and branch selection changes', async () => {
    const oldResponse = deferred<unknown>();
    const { controller, readPort } = fixture();
    readPort.read.mockImplementationOnce(() => oldResponse.promise);
    const oldLoad = controller.load('version-7');
    await vi.waitFor(() => expect(readPort.read).toHaveBeenCalledOnce());
    const oldSignal = readPort.read.mock.calls[0]?.[2];
    controller.switchScope(south);
    expect(oldSignal?.aborted).toBe(true);
    expect(controller.state).toEqual({ status: 'idle' });
    oldResponse.resolve(snapshot);
    await oldLoad;
    expect(controller.state).toEqual({ status: 'idle' });

    readPort.read.mockResolvedValueOnce({ ...snapshot, partnerId: south.partnerId, branchId: south.branchId });
    await controller.load('version-7');
    expect(readPort.read.mock.calls[1]?.[0]).toEqual(south);
    expect(controller.state.status).toBe('ready');
  });

  it('rejects a late denial after scope-key rotation and requires an exact current scope', async () => {
    const response = deferred<unknown>();
    const { controller, readPort } = fixture();
    readPort.read.mockImplementationOnce(() => response.promise);
    const oldLoad = controller.load('version-7');
    await vi.waitFor(() => expect(readPort.read).toHaveBeenCalledOnce());
    const rotated = { ...north, scopeKey: 'selection-rotated' };
    expect(controller.matchesScope(north)).toBe(true);
    controller.switchScope(rotated);
    expect(controller.matchesScope(north)).toBe(false);
    expect(controller.matchesScope(rotated)).toBe(true);
    response.reject(new CanonicalOfferReviewError('review_forbidden'));
    await oldLoad;
    expect(controller.state).toEqual({ status: 'idle' });
    controller.switchScope(north);
    expect(controller.matchesScope(rotated)).toBe(false);
    expect(controller.state).toEqual({ status: 'idle' });
  });

  it('clears a completed version as soon as a different version is selected', async () => {
    const { controller, readPort } = fixture();
    await controller.load('version-7');
    expect(controller.state.status).toBe('ready');
    controller.selectVersion('version-8');
    expect(controller.state).toEqual({ status: 'idle' });
    expect(readPort.read).toHaveBeenCalledTimes(1);
    readPort.read.mockResolvedValueOnce({ ...snapshot, versionId: 'version-8' });
    await controller.load('version-8');
    expect(controller.state).toEqual({ status: 'ready', snapshot: { ...snapshot, versionId: 'version-8' } });
  });

  it('aborts a pending version A read and discards its late result after selecting B', async () => {
    const oldResponse = deferred<unknown>();
    const { controller, readPort } = fixture();
    readPort.read.mockImplementationOnce(() => oldResponse.promise);
    const oldLoad = controller.load('version-7');
    await vi.waitFor(() => expect(readPort.read).toHaveBeenCalledOnce());
    const oldSignal = readPort.read.mock.calls[0]?.[2];
    controller.selectVersion('version-8');
    expect(oldSignal?.aborted).toBe(true);
    expect(controller.state).toEqual({ status: 'idle' });
    oldResponse.resolve(snapshot);
    await oldLoad;
    expect(controller.state).toEqual({ status: 'idle' });
  });

  it('aborts pending reads on disposal and never publishes their late response', async () => {
    const response = deferred<unknown>();
    const { controller, readPort } = fixture();
    readPort.read.mockImplementationOnce(() => response.promise);
    const loading = controller.load('version-7');
    await vi.waitFor(() => expect(readPort.read).toHaveBeenCalledOnce());
    const signal = readPort.read.mock.calls[0]?.[2];
    controller.dispose();
    expect(signal?.aborted).toBe(true);
    response.resolve(snapshot);
    await loading;
    expect(controller.state).toEqual({ status: 'disabled' });
  });

  it('keeps the abort latch through the final authority check', async () => {
    const finalCheck = deferred<void>();
    const { authority, readPort, controller } = fixture();
    authority.assertCurrent.mockResolvedValueOnce().mockImplementationOnce(() => finalCheck.promise);
    const loading = controller.load('version-7');
    await vi.waitFor(() => expect(authority.assertCurrent).toHaveBeenCalledTimes(2));
    const signal = readPort.read.mock.calls[0]?.[2];
    controller.switchScope(south);
    expect(signal?.aborted).toBe(true);
    finalCheck.resolve();
    await loading;
    expect(controller.state).toEqual({ status: 'idle' });
  });

  it('refuses an extended selection scope before the read port', async () => {
    const { controller, readPort } = fixture(true, { ...north, token: 'unexpected' } as OfferReviewScope);
    await controller.load('version-7');
    expect(controller.state).toEqual({ status: 'unavailable' });
    expect(readPort.read).not.toHaveBeenCalled();
  });

  it('refuses a scope with an accessor before calling authority or the read port', async () => {
    const scope = Object.defineProperty({ ...north }, 'branchId', { enumerable: true, get: () => { throw new Error('getter'); } });
    const { controller, authority, readPort } = fixture(true, scope);
    await controller.load('version-7');
    expect(controller.state).toEqual({ status: 'unavailable' });
    expect(authority.assertCurrent).not.toHaveBeenCalled();
    expect(readPort.read).not.toHaveBeenCalled();
  });
});
