'use client';

import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import { CreditOfferReview, type OfferReviewView } from './CreditOfferReview';
import type { OfferReviewController, OfferReviewState } from '@/lib/rewards/credit-offer/review-controller';
import type { OfferReviewScope } from '@/lib/rewards/credit-offer/review-contract';

const disabledServerState: OfferReviewState = Object.freeze({ status: 'disabled' });

export function offerReviewViewForSelection(
  state: OfferReviewState,
  versionId: string,
  scope: OfferReviewScope,
  scopeMatches: boolean,
): OfferReviewView {
  if (!scopeMatches) return { state: state.status === 'disabled' ? 'disabled' : 'idle' };
  if (state.status === 'ready' && (state.snapshot.versionId !== versionId ||
      state.snapshot.partnerId !== scope.partnerId || state.snapshot.branchId !== scope.branchId)) return { state: 'idle' };
  return state.status === 'ready'
    ? { state: 'ready', snapshot: state.snapshot }
    : { state: state.status };
}

/** The caller must inject the disabled-by-default controller and exact version.
 * This bridge supplies no authority, network endpoint or automatic request. */
export function CreditOfferReviewClient({ controller, versionId, scope }: Readonly<{
  controller: OfferReviewController;
  versionId: string;
  scope: OfferReviewScope;
}>) {
  const subscribe = useCallback((notify: () => void) => controller.subscribe(notify), [controller]);
  const getSnapshot = useCallback(() => controller.state, [controller]);
  const state = useSyncExternalStore(subscribe, getSnapshot, () => disabledServerState);
  useLayoutEffect(() => {
    if (!controller.matchesScope(scope)) controller.switchScope(scope);
    controller.selectVersion(versionId);
  }, [controller, versionId, scope]);
  const refresh = useCallback(() => {
    if (controller.matchesScope(scope)) void controller.load(versionId);
  }, [controller, versionId, scope]);
  // The render guard hides A immediately when a reused component receives B,
  // before the layout effect has invalidated A's in-flight request.
  const view = offerReviewViewForSelection(state, versionId, scope, controller.matchesScope(scope));
  return <CreditOfferReview view={view} onRefresh={refresh} />;
}
