import {
  offerReviewStages,
  type OfferReviewAuthority,
  type OfferReviewReadPort,
  type OfferReviewScope,
  type OfferReviewSnapshot,
} from './review-contract';
import { isCanonicalOfferReviewDenial } from './review-canonical-adapter';

/** A local projection only. No transport or administrative action is supplied here. */
export type OfferReviewState =
  | Readonly<{ status: 'disabled' | 'idle' | 'loading' | 'denied' | 'unavailable' }>
  | Readonly<{ status: 'ready'; snapshot: OfferReviewSnapshot }>;

export type OfferReviewControllerOptions = Readonly<{
  scope: OfferReviewScope;
  authority: OfferReviewAuthority;
  readPort: OfferReviewReadPort;
  /** An explicit local opt-in is required; omission is disabled. */
  enabled?: boolean;
}>;

const snapshotKeys = ['approvalStage', 'benefitKind', 'branchId', 'partnerId', 'title', 'versionId', 'versionRevision'];

function hasExactKeys(value: object, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(value);
  return keys.length === expected.length && keys.every(key => typeof key === 'string') &&
    (keys as string[]).sort().every((key, index) => key === expected[index]) &&
    keys.every(key => 'value' in (Object.getOwnPropertyDescriptor(value, key) ?? {}));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isRef(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}

function isScope(scope: OfferReviewScope): boolean {
  try {
    return isPlainRecord(scope) && hasExactKeys(scope, ['branchId', 'partnerId', 'scopeKey']) &&
      isRef(scope.partnerId) && isRef(scope.branchId) && isRef(scope.scopeKey);
  } catch { return false; }
}

/** Rejects extensions rather than silently displaying a partial server object. */
export function decodeOfferReviewSnapshot(
  value: unknown,
  scope: OfferReviewScope,
  versionId: string,
): OfferReviewSnapshot | null {
  try {
    if (!isPlainRecord(value) || !isScope(scope) || !isRef(versionId) || !hasExactKeys(value, snapshotKeys)) return null;
    if (value.partnerId !== scope.partnerId || value.branchId !== scope.branchId || value.versionId !== versionId ||
        value.benefitKind !== 'ordinary' ||
        !isRef(value.versionRevision) || !isRef(value.title) || value.title.length > 160 ||
        !offerReviewStages.includes(value.approvalStage as typeof offerReviewStages[number])) return null;
    return Object.freeze({
      partnerId: scope.partnerId,
      branchId: scope.branchId,
      versionId,
      versionRevision: value.versionRevision,
      title: value.title,
      benefitKind: 'ordinary',
      approvalStage: value.approvalStage as OfferReviewSnapshot['approvalStage'],
    });
  } catch { return null; }
}

export class OfferReviewController {
  private scope: OfferReviewScope;
  private scopeValid: boolean;
  private selectedVersionId: string | null = null;
  private stateValue: OfferReviewState;
  private generation = 0;
  private pending: AbortController | null = null;
  private disposed = false;
  private readonly listeners = new Set<(state: OfferReviewState) => void>();
  private readonly enabled: boolean;

  constructor(private readonly options: OfferReviewControllerOptions) {
    this.scopeValid = isScope(options.scope);
    this.scope = this.scopeValid ? Object.freeze({ ...options.scope }) : Object.freeze({ partnerId: '', branchId: '', scopeKey: '' });
    this.enabled = options.enabled === true;
    this.stateValue = { status: this.enabled ? 'idle' : 'disabled' };
  }

  get state(): OfferReviewState { return this.stateValue; }

  /** Synchronous render guard for a reused bridge before its layout effect runs. */
  matchesScope(scope: OfferReviewScope): boolean {
    return !this.disposed && this.scopeValid && isScope(scope) &&
      scope.partnerId === this.scope.partnerId &&
      scope.branchId === this.scope.branchId &&
      scope.scopeKey === this.scope.scopeKey;
  }

  subscribe(listener: (state: OfferReviewState) => void): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish(state: OfferReviewState): void {
    this.stateValue = Object.freeze(state);
    for (const listener of this.listeners) listener(this.stateValue);
  }

  private invalidate(): void {
    ++this.generation;
    this.pending?.abort();
    this.pending = null;
  }

  switchScope(scope: OfferReviewScope): void {
    if (this.disposed) return;
    this.invalidate();
    this.scopeValid = isScope(scope);
    this.scope = this.scopeValid ? Object.freeze({ ...scope }) : Object.freeze({ partnerId: '', branchId: '', scopeKey: '' });
    this.selectedVersionId = null;
    this.publish({ status: this.enabled ? 'idle' : 'disabled' });
  }

  /** Selection changes clear the prior version before another read can start. */
  selectVersion(versionId: string): void {
    if (this.disposed || this.selectedVersionId === versionId) return;
    this.invalidate();
    this.selectedVersionId = versionId;
    this.publish({ status: this.enabled ? 'idle' : 'disabled' });
  }

  async load(versionId: string): Promise<void> {
    if (!this.enabled || this.disposed) return;
    this.invalidate();
    this.selectedVersionId = versionId;
    const generation = this.generation;
    const scope = Object.freeze({ ...this.scope });
    if (!this.scopeValid || !isScope(scope) || !isRef(versionId)) {
      this.publish({ status: 'unavailable' });
      return;
    }
    const current = () => {
      if (this.disposed || generation !== this.generation) return false;
      try { return this.options.authority.isCurrent(scope); } catch { return false; }
    };
    this.publish({ status: 'loading' });
    try {
      if (!current()) { if (generation === this.generation) this.publish({ status: 'denied' }); return; }
      await this.options.authority.assertCurrent(scope);
    } catch {
      if (generation === this.generation && !this.disposed) this.publish({ status: 'denied' });
      return;
    }
    if (!current()) { if (generation === this.generation && !this.disposed) this.publish({ status: 'denied' }); return; }

    const pending = new AbortController();
    this.pending = pending;
    try {
      let raw: unknown;
      try {
        raw = await this.options.readPort.read(scope, versionId, pending.signal);
      } catch (error) {
        if (generation === this.generation && !this.disposed && !pending.signal.aborted) {
          this.publish({ status: !current() || isCanonicalOfferReviewDenial(error) ? 'denied' : 'unavailable' });
        }
        return;
      }
      if (!current() || pending.signal.aborted) {
        if (generation === this.generation && !this.disposed && !pending.signal.aborted) this.publish({ status: 'denied' });
        return;
      }
      const snapshot = decodeOfferReviewSnapshot(raw, scope, versionId);
      if (!snapshot) { this.publish({ status: 'unavailable' }); return; }
      try {
        await this.options.authority.assertCurrent(scope);
      } catch {
        if (generation === this.generation && !this.disposed) this.publish({ status: 'denied' });
        return;
      }
      if (!current() || pending.signal.aborted) {
        if (generation === this.generation && !this.disposed && !pending.signal.aborted) this.publish({ status: 'denied' });
        return;
      }
      this.publish({ status: 'ready', snapshot });
    } finally {
      if (this.pending === pending) this.pending = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidate();
    this.listeners.clear();
    this.stateValue = Object.freeze({ status: 'disabled' });
  }
}
