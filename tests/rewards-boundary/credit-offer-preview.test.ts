import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CreditOfferPreview } from '@/components/rewards/credit-offer/CreditOfferPreview';
import { initialOfferDraft, isCreditOfferPreviewEnabled, parseOfferPence, publicationRefusal, submitOfferDryRun, type OfferDraft } from '@/lib/rewards/credit-offer/preview';

const draft: OfferDraft = { ...initialOfferDraft, title: 'Fictional food offer', kind: 'percent', value: '10.00', minimumPurchase: '0.00', maximumSaving: '5.00', allocation: '100.00', branchIds: ['demo-north'], partialCredit: true };

describe('ordinary offer configuration dry run', () => {
  it('fails closed in production and requires the exact flag', () => {
    expect(isCreditOfferPreviewEnabled({ NODE_ENV: 'production', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' })).toBe(false);
    expect(isCreditOfferPreviewEnabled({ NODE_ENV: 'development', ACCQUI_CREDIT_MODEL_PREVIEW: 'TRUE' })).toBe(false);
    expect(isCreditOfferPreviewEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(isCreditOfferPreviewEnabled({ NODE_ENV: 'development', ACCQUI_CREDIT_MODEL_PREVIEW: 'true' })).toBe(true);
  });
  it('starts without invented offer amounts, scopes or allocations', () => {
    expect(initialOfferDraft.value).toBe('');
    expect(initialOfferDraft.allocation).toBe('');
    expect(initialOfferDraft.branchIds).toEqual([]);
    expect(submitOfferDryRun(initialOfferDraft, 1).ok).toBe(false);
  });
  it('parses exact pennies and rejects ambiguous or unsafe decimal input', () => {
    expect(parseOfferPence('0.29')).toBe(29);
    expect(parseOfferPence('10.5')).toBe(1050);
    for (const value of ['1e2', '-1', '+1', '.50', '00.5', '1.001', ' 1', '1 ', '', '10000', 'NaN']) expect(parseOfferPence(value)).toBeNull();
    expect(parseOfferPence(null as unknown as string)).toBeNull();
  });
  it('validates a percentage snapshot using basis points and distinct money fields', () => {
    const result = submitOfferDryRun({ ...draft, value: '12.25' }, 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.version).toMatchObject({ value: 1225, maximumSavingPence: 500, allocationPence: 10000, partialCredit: true, approvalState: 'not_approved', publicationState: 'not_published' });
  });
  it('supports fixed ordinary discounts but refuses contradictory maximums', () => {
    expect(submitOfferDryRun({ ...draft, kind: 'fixed', value: '5.00' }, 1).ok).toBe(true);
    expect(submitOfferDryRun({ ...draft, kind: 'fixed', value: '7.00' }, 1).ok).toBe(false);
  });
  it('rejects negative, zero, malformed and excessive percent and allocation values', () => {
    for (const value of ['0', '-10', '100.01', '10.001']) expect(submitOfferDryRun({ ...draft, value }, 1).ok).toBe(false);
    for (const allocation of ['0', '-1', '4.99', '100.000']) expect(submitOfferDryRun({ ...draft, allocation }, 1).ok).toBe(false);
    expect(submitOfferDryRun({ ...draft, maximumSaving: '0' }, 1).ok).toBe(false);
    expect(submitOfferDryRun({ ...draft, minimumPurchase: '-1' }, 1).ok).toBe(false);
  });
  it('rejects unknown scope, duplicate scope, absent scope and nonordinary offers', () => {
    for (const branchIds of [[], ['real-branch'], ['demo-north', 'demo-north']]) expect(submitOfferDryRun({ ...draft, branchIds }, 1).ok).toBe(false);
    expect(submitOfferDryRun({ ...draft, kind: 'welcome' as OfferDraft['kind'] }, 1).ok).toBe(false);
    expect(submitOfferDryRun({ ...draft, purchaseBasis: 'anything' as OfferDraft['purchaseBasis'] }, 1).ok).toBe(false);
  });
  it('requires full partner contribution and an explicit partial-credit boolean', () => {
    expect(submitOfferDryRun({ ...draft, contribution: 'Accqui_reimbursement' as OfferDraft['contribution'] }, 1).ok).toBe(false);
    expect(submitOfferDryRun({ ...draft, partialCredit: undefined as unknown as boolean }, 1).ok).toBe(false);
    const result = submitOfferDryRun({ ...draft, partialCredit: false }, 1);
    expect(result.ok && result.version.partialCredit).toBe(false);
  });
  it('freezes submitted versions independently of later draft and branch edits', () => {
    const input = { ...draft, branchIds: ['demo-north'] };
    const result = submitOfferDryRun(input, 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    input.title = 'Changed title'; input.branchIds.push('demo-south'); input.maximumSaving = '2.00';
    expect(result.version.title).toBe(draft.title);
    expect(result.version.maximumSavingPence).toBe(500);
    expect(result.version.branchIds).toEqual(['demo-north']);
    expect(Object.isFrozen(result.version)).toBe(true);
    expect(Object.isFrozen(result.version.branchIds)).toBe(true);
    const second = submitOfferDryRun(input, 2);
    expect(second.ok && second.version.id).toBe('SIM-OFFER-2');
  });
  it('never treats a validated local version as approved or publishable', () => {
    const result = submitOfferDryRun(draft, 1);
    expect(publicationRefusal(result.ok ? result.version : null)).toContain('no authoritative');
    expect(publicationRefusal(null)).toContain('approved server version');
  });
  it('renders the required explicit simulation and funding boundaries', () => {
    const html = renderToStaticMarkup(createElement(CreditOfferPreview));
    expect(html).toContain('Local dry run');
    expect(html).toContain('fictional offers only');
    expect(html).toContain('Partner funds the discount');
    expect(html).toContain('pays the remainder directly');
    expect(html).toContain('Immutable submitted versions');
    expect(html).toContain('Permit a smaller saving');
  });
  it('keeps the new surface disconnected from writes, storage and permission creation', () => {
    for (const path of ['src/components/rewards/credit-offer/CreditOfferPreview.tsx', 'src/lib/rewards/credit-offer/preview.ts']) {
      expect(readFileSync(path, 'utf8')).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|\/api\/|useActionState|['"]use server['"]|gateway|transport/);
    }
    expect(readFileSync('src/app/partners/portal/credit-offer-preview/page.tsx', 'utf8')).toContain('if (!isCreditOfferPreviewEnabled(process.env)) notFound()');
  });
});
