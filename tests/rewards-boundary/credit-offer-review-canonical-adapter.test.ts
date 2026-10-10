import { describe, expect, it, vi } from 'vitest';
import {
  CanonicalOfferReviewError,
  createCanonicalOfferReviewReadPort,
  isCanonicalOfferReviewDenial,
  type CanonicalOfferReviewResponse,
} from '@/lib/rewards/credit-offer/review-canonical-adapter';
import type { OfferReviewScope } from '@/lib/rewards/credit-offer/review-contract';

const scope = { partnerId: 'partner-a', branchId: 'branch-a', scopeKey: 'scope-a' };
const versionId = 'version-7';
const canonical = {
  partnerId: scope.partnerId,
  branchId: scope.branchId,
  versionId,
  versionRevision: 'revision-3',
  title: 'A local offer',
  benefitKind: 'ordinary',
  proposalStage: 'submitted',
};
const signal = new AbortController().signal;

function enabled(response: CanonicalOfferReviewResponse) {
  const request = vi.fn(async () => response);
  return { port: createCanonicalOfferReviewReadPort({ enabled: true, request }), request };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({
    code,
    message: 'Offer review could not be completed.',
  });
}

describe('canonical ordinary offer review adapter', () => {
  it('defaults off, and missing configuration makes no request', async () => {
    const request = vi.fn(async () => ({ status: 200, body: { snapshot: canonical } }));
    await expectCode(createCanonicalOfferReviewReadPort({ request }).read(scope, versionId, signal), 'review_unavailable');
    await expectCode(createCanonicalOfferReviewReadPort({ enabled: true }).read(scope, versionId, signal), 'review_unavailable');
    expect(request).not.toHaveBeenCalled();
  });

  it('projects precisely seven canonical fields into the local display shape', async () => {
    const { port, request } = enabled({ status: 200, body: { snapshot: canonical } });
    const result = await port.read(scope, versionId, signal);
    expect(request).toHaveBeenCalledExactlyOnceWith(versionId, signal);
    expect(result).toEqual({
      partnerId: scope.partnerId,
      branchId: scope.branchId,
      versionId,
      versionRevision: 'revision-3',
      title: 'A local offer',
      benefitKind: 'ordinary',
      approvalStage: 'submitted',
    });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('rejects foreign, stale, malformed and extended canonical snapshots', async () => {
    const cases: unknown[] = [
      { ...canonical, partnerId: 'partner-b' },
      { ...canonical, branchId: 'branch-b' },
      { ...canonical, versionId: 'version-8' },
      { ...canonical, versionRevision: ' revision-3' },
      { ...canonical, benefitKind: 'points' },
      { ...canonical, proposalStage: 'published' },
      { ...canonical, title: '' },
      { ...canonical, allocation: 200 },
      { ...canonical, publicationState: 'unpublished' },
      Object.defineProperty({ ...canonical }, 'title', { get: () => 'A local offer' }),
      Object.assign(Object.create({ inherited: true }), canonical),
      null,
    ];
    for (const snapshot of cases) {
      const { port } = enabled({ status: 200, body: { snapshot } });
      await expectCode(port.read(scope, versionId, signal), 'review_unavailable');
    }
    const { port } = enabled({ status: 200, body: { snapshot: canonical, funding: 'private' } });
    await expectCode(port.read(scope, versionId, signal), 'review_unavailable');
  });

  it('rejects invalid local scope and version before invoking the request', async () => {
    const { port, request } = enabled({ status: 200, body: { snapshot: canonical } });
    await expectCode(port.read({ ...scope, partnerId: 'partner b' }, versionId, signal), 'invalid_request');
    await expectCode(port.read({ ...scope, other: 'x' } as OfferReviewScope, versionId, signal), 'invalid_request');
    await expectCode(port.read(scope, 'version/7', signal), 'invalid_request');
    expect(request).not.toHaveBeenCalled();
  });

  it('maps only exact canonical status and code pairs to safe local errors', async () => {
    const cases = [
      [400, 'invalid_request'], [401, 'unauthorized'], [403, 'review_forbidden'],
      [404, 'version_not_found'], [503, 'review_unavailable'],
    ] as const;
    for (const [status, code] of cases) {
      const { port } = enabled({ status, body: { code, message: 'Offer review could not be completed.' } });
      try {
        await port.read(scope, versionId, signal);
        throw new Error('Expected the read to fail');
      } catch (error) {
        expect(error).toBeInstanceOf(CanonicalOfferReviewError);
        expect(error).toMatchObject({ code, message: 'Offer review could not be completed.' });
        expect(isCanonicalOfferReviewDenial(error)).toBe(code === 'unauthorized' || code === 'review_forbidden');
      }
    }
    const mismatched = enabled({ status: 200, body: { code: 'review_forbidden', message: 'Offer review could not be completed.' } });
    await expectCode(mismatched.port.read(scope, versionId, signal), 'review_unavailable');
    const extended = enabled({ status: 403, body: { code: 'review_forbidden', message: 'Sensitive detail', stack: 'secret' } });
    await expectCode(extended.port.read(scope, versionId, signal), 'review_unavailable');
  });

  it('converts thrown backend values and malformed transport responses to safe unavailability', async () => {
    const backendDetail = 'internal SQL and account information';
    const request = vi.fn(async (): Promise<CanonicalOfferReviewResponse> => { throw new Error(backendDetail); });
    const port = createCanonicalOfferReviewReadPort({ enabled: true, request });
    try {
      await port.read(scope, versionId, signal);
      throw new Error('Expected the read to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(CanonicalOfferReviewError);
      expect(String(error)).not.toContain(backendDetail);
      expect(Object.keys(error as object)).toEqual(['name', 'code']);
    }
    const malformed = enabled({ status: 200, body: Object.defineProperty({}, 'snapshot', { get: () => canonical }) });
    await expectCode(malformed.port.read(scope, versionId, signal), 'review_unavailable');
    const spoofed = createCanonicalOfferReviewReadPort({
      enabled: true,
      request: async () => { throw new CanonicalOfferReviewError('review_forbidden'); },
    });
    await expectCode(spoofed.read(scope, versionId, signal), 'review_unavailable');
  });
});
