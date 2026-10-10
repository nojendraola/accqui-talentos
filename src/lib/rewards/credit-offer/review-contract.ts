/** Local read projection only. The canonical disabled backend read shape is
 * mapped into this allowlist by the separate adapter; no endpoint is mounted.
 * These stages are display labels, not approval or publication authority. */
export const offerReviewStages = ['draft', 'submitted', 'approved', 'declined'] as const;
export type OfferReviewStage = typeof offerReviewStages[number];

export type OfferReviewScope = Readonly<{
  partnerId: string;
  branchId: string;
  /** Opaque current server selection/session identity, not a bearer credential. */
  scopeKey: string;
}>;

export type OfferReviewSnapshot = Readonly<{
  partnerId: string;
  branchId: string;
  versionId: string;
  versionRevision: string;
  title: string;
  benefitKind: 'ordinary';
  approvalStage: OfferReviewStage;
}>;

export interface OfferReviewAuthority {
  /** Must use genuine current server authority; a cookie/request snapshot alone
   * or a constant-true implementation cannot establish this in operation. */
  assertCurrent(scope: OfferReviewScope): Promise<void>;
  /** Local invalidation latch for pending work and account/branch switches. */
  isCurrent(scope: OfferReviewScope): boolean;
}

export interface OfferReviewReadPort {
  /** Injected read only; no HTTP path, mutable action or idempotency key assumed. */
  read(scope: OfferReviewScope, versionId: string, signal: AbortSignal): Promise<unknown>;
}
