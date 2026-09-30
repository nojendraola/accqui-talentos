// Mirror the API's fixed boundary. Only vouchers already issued when the
// founder agreed to honour existing terms are exempt from the new rent gate.
export const LEGACY_VOUCHER_TERMS_CUTOFF = "2026-09-30T20:00:08.000Z";

export function hasOriginalVoucherTerms(issuedAt: string): boolean {
  const issued = Date.parse(issuedAt);
  return Number.isFinite(issued) && issued < Date.parse(LEGACY_VOUCHER_TERMS_CUTOFF);
}
