import { describe, it, expect } from 'vitest';
import { creditPreview, creditPreviewEnabled, issuedUnspentPence, pounds } from './preview';

describe('isolated customer credit preview', () => {
  it('cannot be enabled in production even with explicit flag', () => {
    expect(creditPreviewEnabled({ NODE_ENV: 'production', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' })).toBe(false);
  });
  it('requires exact explicit opt-in outside production', () => {
    expect(creditPreviewEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(creditPreviewEnabled({ NODE_ENV: 'test', ACCQUI_CREDIT_MODEL_PREVIEW: 'TRUE' })).toBe(false);
    expect(creditPreviewEnabled({ NODE_ENV: 'development', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' })).toBe(true);
  });
  it('keeps reservations outside available and upcoming outside issued credit', () => {
    const sample = creditPreview('reserved');
    expect(sample.availablePence).toBe(4800);
    expect(sample.reservedPence).toBe(200);
    expect(issuedUnspentPence(sample)).toBe(5000);
    expect(sample.upcomingPence).toBe(0);
    expect(sample.savedThisMonthPence).toBe(0);
  });
  it.each(['expired', 'processing'] as const)('does not award or unlock credit for %s', state => {
    const sample = creditPreview(state);
    expect(sample.availablePence).toBe(0);
    expect(sample.lockedPence).toBe(4800);
    expect(sample.reservedPence).toBe(0);
    expect(issuedUnspentPence(sample)).toBe(4800);
  });
  it('shows the completed contract example separately from reserved checkout', () => {
    const completed = creditPreview('active');
    expect(completed.availablePence).toBe(4800);
    expect(completed.reservedPence).toBe(0);
    expect(completed.savedThisMonthPence).toBe(200);
    expect(completed.savedOverallPence).toBe(200);
  });
  it('formats exact integer pence and rejects unsafe amounts', () => {
    expect(pounds(4800)).toBe('£48.00');
    expect(pounds(1)).toBe('£0.01');
    for (const invalid of [-1, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) expect(() => pounds(invalid)).toThrow();
  });
});
