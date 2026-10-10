import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CreditPartnerPreview } from '@/components/rewards/credit-partner/CreditPartnerPreview';
import { initialPreviewState, isCreditPartnerPreviewEnabled, parsePreviewPence, previewReducer } from '@/lib/rewards/credit-partner/preview';

describe('fictional partner checkout', () => {
  it('renders a visibly fictional, unconnected purchase form', () => {
    const html = renderToStaticMarkup(createElement(CreditPartnerPreview));
    expect(html).toContain('Simulation preview');
    expect(html).toContain('camera is not connected');
    expect(html).toContain('Eligible food subtotal');
    expect(html).toContain('Excluded subtotal');
    expect(html).toContain('never enter a real customer code');
    expect(html).not.toContain('Payment received — simulate only');
  });
  it('refuses production even with the preview flag', () => {
    expect(isCreditPartnerPreviewEnabled({ NODE_ENV: 'production', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' })).toBe(false);
    expect(isCreditPartnerPreviewEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(isCreditPartnerPreviewEnabled({ NODE_ENV: 'test', ACCQUI_CREDIT_MODEL_PREVIEW: 'TRUE' })).toBe(false);
    expect(isCreditPartnerPreviewEnabled({ NODE_ENV: 'development', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' })).toBe(true);
  });
  it('parses decimal strings into pence without floating point pound multiplication', () => {
    expect(parsePreviewPence('0.29')).toBe(29);
    expect(parsePreviewPence('20')).toBe(2000);
    expect(parsePreviewPence('20.1')).toBe(2010);
    for (const invalid of ['', '-1', '+1', '1e3', 'NaN', ' 20', '20 ', '.5', '01', '1.001', '10000', 'Infinity']) expect(parsePreviewPence(invalid)).toBeNull();
  });
  it('matches the agreed £20/£2/£18 fixture without an ordinary consent action', () => {
    const state = previewReducer(initialPreviewState, { type: 'preview' });
    expect(state.quote).toMatchObject({ totalPence: 2000, savingPence: 200, payablePence: 1800, requiresCustomerConsent: false });
    const receipt = previewReducer(state, { type: 'complete', reference: state.quote!.reference, revision: state.revision });
    expect(receipt.status).toBe('completed');
    expect(receipt.receipt).toEqual(state.quote);
  });
  it('includes excluded amounts and fees in the total but not the saving', () => {
    const edited = previewReducer(initialPreviewState, { type: 'edit', field: 'excluded', value: '5.00' });
    const state = previewReducer(edited, { type: 'preview' });
    expect(state.quote).toMatchObject({ totalPence: 2500, savingPence: 200, payablePence: 2300 });
  });
  it('cannot complete a stale quote after a basket change or even after reverting it', () => {
    const old = previewReducer(initialPreviewState, { type: 'preview' });
    const changed = previewReducer(old, { type: 'edit', field: 'eligible', value: '30.00' });
    const reverted = previewReducer(changed, { type: 'edit', field: 'eligible', value: '20.00' });
    expect(reverted.quote).toBeNull();
    const fresh = previewReducer(reverted, { type: 'preview' });
    expect(previewReducer(fresh, { type: 'complete', reference: old.quote!.reference, revision: old.revision })).toBe(fresh);
    expect(previewReducer(fresh, { type: 'complete', reference: fresh.quote!.reference, revision: fresh.revision }).status).toBe('completed');
  });
  it('code edits invalidate an existing preview', () => {
    const state = previewReducer(initialPreviewState, { type: 'preview' });
    const changed = previewReducer(state, { type: 'edit', field: 'code', value: 'REAL-CODE' });
    expect(changed.quote).toBeNull();
    expect(previewReducer(changed, { type: 'preview' }).status).toBe('entry');
  });
  it('refuses malformed input, zero saving and a purchase beyond the fictional balance', () => {
    for (const value of ['-20', '0', '0.01', '500.10', '20.000']) {
      const state = previewReducer(initialPreviewState, { type: 'edit', field: 'eligible', value });
      expect(previewReducer(state, { type: 'preview' }).quote).toBeNull();
    }
  });
  it('completes once and cannot mutate a completed purchase', () => {
    const preview = previewReducer(initialPreviewState, { type: 'preview' });
    const action = { type: 'complete' as const, reference: preview.quote!.reference, revision: preview.revision };
    const complete = previewReducer(preview, action);
    expect(previewReducer(complete, action)).toBe(complete);
    expect(previewReducer(complete, { type: 'edit', field: 'eligible', value: '40' })).toBe(complete);
    expect(previewReducer(complete, { type: 'cancel' })).toBe(complete);
  });
  it('retains original receipt on a single simulated correction', () => {
    const preview = previewReducer(initialPreviewState, { type: 'preview' });
    const completed = previewReducer(preview, { type: 'complete', reference: preview.quote!.reference, revision: preview.revision });
    const corrected = previewReducer(completed, { type: 'correct' });
    expect(corrected.status).toBe('corrected');
    expect(corrected.receipt).toEqual(completed.receipt);
    expect(previewReducer(corrected, { type: 'correct' })).toBe(corrected);
  });
  it('cannot complete a cancelled simulation and starts with a new reference after reset', () => {
    const preview = previewReducer(initialPreviewState, { type: 'preview' });
    const cancelled = previewReducer(preview, { type: 'cancel' });
    expect(previewReducer(cancelled, { type: 'complete', reference: preview.quote!.reference, revision: preview.revision })).toBe(cancelled);
    const fresh = previewReducer(previewReducer(cancelled, { type: 'reset' }), { type: 'preview' });
    expect(fresh.quote!.reference).not.toBe(preview.quote!.reference);
  });
  it('keeps simulation source disconnected from APIs, storage and payment transports', () => {
    for (const path of ['src/components/rewards/credit-partner/CreditPartnerPreview.tsx', 'src/lib/rewards/credit-partner/preview.ts']) {
      const source = readFileSync(path, 'utf8');
      expect(source).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|\/api\/|useActionState|['"]use server['"]|gateway|transport|partner-redemption-action/);
    }
    const page = readFileSync('src/app/partners/portal/credit-preview/page.tsx', 'utf8');
    expect(page).toContain('if (!isCreditPartnerPreviewEnabled(process.env)) notFound()');
  });
});
