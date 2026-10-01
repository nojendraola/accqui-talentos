// Honour only vouchers issued before the fixed founder-agreed boundary.
// Keep this policy byte-identical in the API and web repositories.
export const LEGACY_VOUCHER_TERMS_CUTOFF = '2026-09-30T20:00:08.000Z';

const ISSUANCE_TIMESTAMP = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export function hasOriginalVoucherTerms(issuedAt: string): boolean {
  if (typeof issuedAt !== 'string') return false;
  const match = ISSUANCE_TIMESTAMP.exec(issuedAt);
  // Also reject a trailing newline, which JavaScript's $ anchor can accept.
  if (!match || match[0] !== issuedAt) return false;

  // Validate the stated calendar day before applying its timezone offset:
  // Date.parse alone silently normalises impossible dates such as February 30.
  const calendarDay = issuedAt.slice(0, 10);
  const day = new Date(`${calendarDay}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== calendarDay) return false;

  const issued = Date.parse(issuedAt);
  return Number.isFinite(issued) && issued < Date.parse(LEGACY_VOUCHER_TERMS_CUTOFF);
}
