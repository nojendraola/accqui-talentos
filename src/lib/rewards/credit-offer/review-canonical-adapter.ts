import type {
  OfferReviewReadPort,
  OfferReviewScope,
  OfferReviewSnapshot,
} from './review-contract';

/** Transport-neutral response from a separately reviewed, authenticated request. */
export type CanonicalOfferReviewResponse = Readonly<{ status: number; body: unknown }>;
export type CanonicalOfferReviewRequest = (
  versionId: string,
  signal: AbortSignal,
) => Promise<CanonicalOfferReviewResponse>;

export type CanonicalOfferReviewCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'review_forbidden'
  | 'version_not_found'
  | 'review_unavailable';

const safeMessage = 'Offer review could not be completed.';
const errorStatuses: Readonly<Record<CanonicalOfferReviewCode, number>> = Object.freeze({
  invalid_request: 400,
  unauthorized: 401,
  review_forbidden: 403,
  version_not_found: 404,
  review_unavailable: 503,
});

/** Contains only a reviewed code and fixed local message, never backend data. */
export class CanonicalOfferReviewError extends Error {
  readonly code: CanonicalOfferReviewCode;

  constructor(code: CanonicalOfferReviewCode) {
    super(safeMessage);
    this.name = 'CanonicalOfferReviewError';
    this.code = code;
  }
}

export function isCanonicalOfferReviewDenial(error: unknown): boolean {
  return error instanceof CanonicalOfferReviewError &&
    (error.code === 'unauthorized' || error.code === 'review_forbidden');
}

export type CanonicalOfferReviewAdapterOptions = Readonly<{
  /** Omission and missing request configuration both fail closed. */
  enabled?: boolean;
  /** Auth, URL, method and route selection belong to the caller. */
  request?: CanonicalOfferReviewRequest;
}>;

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function exactDataKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(value);
  return keys.length === expected.length && keys.every(key => typeof key === 'string') &&
    expected.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor !== undefined && 'value' in descriptor;
    });
}

// The canonical service accepts these exact reference and title grammars.
function reference(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
}

function title(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}

const scopeKeys = ['partnerId', 'branchId', 'scopeKey'];
const snapshotKeys = [
  'partnerId', 'branchId', 'versionId', 'versionRevision', 'title', 'benefitKind', 'proposalStage',
];
const stages = ['draft', 'submitted', 'approved', 'declined'] as const;

function validScope(value: unknown): value is OfferReviewScope {
  return plainRecord(value) && exactDataKeys(value, scopeKeys) &&
    reference(value.partnerId) && reference(value.branchId) && reference(value.scopeKey);
}

function decodeSnapshot(
  body: unknown,
  scope: OfferReviewScope,
  versionId: string,
): OfferReviewSnapshot | null {
  if (!plainRecord(body) || !exactDataKeys(body, ['snapshot'])) return null;
  const value = body.snapshot;
  if (!plainRecord(value) || !exactDataKeys(value, snapshotKeys) ||
    value.partnerId !== scope.partnerId || value.branchId !== scope.branchId ||
    value.versionId !== versionId || !reference(value.versionRevision) ||
    !title(value.title) || value.benefitKind !== 'ordinary' ||
    !stages.includes(value.proposalStage as typeof stages[number])) return null;
  return Object.freeze({
    partnerId: scope.partnerId,
    branchId: scope.branchId,
    versionId,
    versionRevision: value.versionRevision,
    title: value.title,
    benefitKind: 'ordinary',
    approvalStage: value.proposalStage as OfferReviewSnapshot['approvalStage'],
  });
}

function decodeError(status: number, body: unknown): CanonicalOfferReviewCode {
  if (!plainRecord(body) || !exactDataKeys(body, ['code', 'message']) ||
    body.message !== safeMessage || typeof body.code !== 'string' ||
    !Object.hasOwn(errorStatuses, body.code)) return 'review_unavailable';
  const code = body.code as CanonicalOfferReviewCode;
  return errorStatuses[code] === status ? code : 'review_unavailable';
}

/** No endpoint, fetch, actor claims or mutable operation are supplied by this port. */
export function createCanonicalOfferReviewReadPort(
  options: CanonicalOfferReviewAdapterOptions = {},
): OfferReviewReadPort {
  const request = options.enabled === true && typeof options.request === 'function'
    ? options.request : null;
  return Object.freeze({
    async read(scope: OfferReviewScope, versionId: string, signal: AbortSignal): Promise<OfferReviewSnapshot> {
      if (!request) throw new CanonicalOfferReviewError('review_unavailable');
      try {
        if (!validScope(scope) || !reference(versionId)) {
          throw new CanonicalOfferReviewError('invalid_request');
        }
        let response: CanonicalOfferReviewResponse;
        try {
          response = await request(versionId, signal);
        } catch {
          // An injected transport's thrown value is untrusted, including one
          // that happens to be an instance of our own local error class.
          throw new CanonicalOfferReviewError('review_unavailable');
        }
        if (!plainRecord(response) || !exactDataKeys(response, ['status', 'body']) ||
          !Number.isInteger(response.status)) throw new CanonicalOfferReviewError('review_unavailable');
        if (response.status === 200) {
          const snapshot = decodeSnapshot(response.body, scope, versionId);
          if (snapshot) return snapshot;
          throw new CanonicalOfferReviewError('review_unavailable');
        }
        throw new CanonicalOfferReviewError(decodeError(response.status, response.body));
      } catch (error) {
        if (error instanceof CanonicalOfferReviewError) throw error;
        throw new CanonicalOfferReviewError('review_unavailable');
      }
    },
  });
}
