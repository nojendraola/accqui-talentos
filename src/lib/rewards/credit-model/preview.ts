/** Development fixtures only. No account, provider or ledger reads/writes. */
export type PreviewState = 'active' | 'reserved' | 'expired' | 'processing';
export type CreditPreview = {
  state: PreviewState;
  availablePence: number;
  lockedPence: number;
  reservedPence: number;
  upcomingPence: number;
  savedThisMonthPence: number;
  savedOverallPence: number;
  membershipLabel: string;
  membershipDescription: string;
};
export function creditPreviewEnabled(env: { NODE_ENV?: string; ACCQUI_CREDIT_MODEL_PREVIEW?: string }): boolean {
  return env.NODE_ENV !== 'production' && env.ACCQUI_CREDIT_MODEL_PREVIEW === 'true';
}
export function pounds(pence: number): string {
  if (!Number.isSafeInteger(pence) || pence < 0) throw new Error('Expected nonnegative integer pence');
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
}
export function creditPreview(state: PreviewState): CreditPreview {
  const base = { state, availablePence: 0, lockedPence: 0, reservedPence: 0, upcomingPence: 0, savedThisMonthPence: 200, savedOverallPence: 200 };
  if (state === 'active') return { ...base, availablePence: 4800, membershipLabel: 'Membership active', membershipDescription: 'Sample: day 1 of a 30-day membership. The £20 purchase is complete: £2 credit used and £18 paid.' };
  if (state === 'reserved') return { ...base, availablePence: 4800, reservedPence: 200, savedThisMonthPence: 0, savedOverallPence: 0, membershipLabel: 'Membership active', membershipDescription: 'Alternative sample before payment: £2 of the initial £50 is reserved. The purchase has not completed and no saving is recorded.' };
  if (state === 'expired') return { ...base, lockedPence: 4800, membershipLabel: 'Membership expired', membershipDescription: 'Unused credit stays yours. Eligible rent reverification unlocks it.' };
  return { ...base, lockedPence: 4800, membershipLabel: 'Verification processing', membershipDescription: 'Sample expired membership awaiting review. No new credit has been awarded. A review would not interrupt membership that is still valid.' };
}
/** Available already excludes reservations. Upcoming is not issued credit. */
export function issuedUnspentPence(balance: CreditPreview): number {
  return balance.availablePence + balance.lockedPence + balance.reservedPence;
}
