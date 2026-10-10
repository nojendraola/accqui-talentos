/** Local configuration rehearsal. No approval, publication, pricing authority or persistence. */
export const FICTIONAL_BRANCHES = [
  { id: 'demo-north', label: 'Fictional North branch' },
  { id: 'demo-south', label: 'Fictional South branch' },
] as const;
export function isCreditOfferPreviewEnabled(environment: { NODE_ENV?: string; ACCQUI_CREDIT_MODEL_PREVIEW?: string }) {
  return environment.NODE_ENV !== 'production' && environment.ACCQUI_CREDIT_MODEL_PREVIEW === 'true';
}
export type OfferDraft = {
  title: string;
  kind: 'percent' | 'fixed';
  value: string;
  purchaseBasis: 'whole_bill' | 'eligible_subtotal';
  minimumPurchase: string;
  maximumSaving: string;
  partialCredit: boolean;
  branchIds: readonly string[];
  allocation: string;
  contribution: 'partner_absorbs_full_discount';
};
export const initialOfferDraft: OfferDraft = {
  title: '', kind: 'percent', value: '', purchaseBasis: 'eligible_subtotal',
  minimumPurchase: '', maximumSaving: '', partialCredit: false, branchIds: [], allocation: '',
  contribution: 'partner_absorbs_full_discount',
};
export function parseOfferPence(raw: string): number | null {
  if (typeof raw !== 'string' || !/^(0|[1-9]\d{0,3})(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
export type OfferVersion = Readonly<{
  id: string; title: string; kind: 'percent' | 'fixed'; value: number;
  purchaseBasis: 'whole_bill' | 'eligible_subtotal'; minimumPurchasePence: number;
  maximumSavingPence: number; partialCredit: boolean; branchIds: readonly string[];
  allocationPence: number; contribution: 'partner_absorbs_full_discount';
  approvalState: 'not_approved'; publicationState: 'not_published';
}>;
export type ValidationResult = { ok: true; version: OfferVersion } | { ok: false; errors: string[] };
export function submitOfferDryRun(draft: OfferDraft, sequence: number): ValidationResult {
  const errors: string[] = [];
  const minimum = parseOfferPence(draft.minimumPurchase);
  const maximum = parseOfferPence(draft.maximumSaving);
  const allocation = parseOfferPence(draft.allocation);
  const value = parseOfferPence(draft.value); // Percent uses hundredths of a percent (basis points).
  const title = typeof draft.title === 'string' ? draft.title.trim() : '';
  if (title.length < 3 || title.length > 80) errors.push('Use a fictional offer title between 3 and 80 characters.');
  if (draft.kind !== 'percent' && draft.kind !== 'fixed') errors.push('Only ordinary percent or fixed money-off offers are supported.');
  if (draft.purchaseBasis !== 'whole_bill' && draft.purchaseBasis !== 'eligible_subtotal') errors.push('Choose the whole bill or the eligible subtotal as the qualifying purchase basis.');
  if (value === null || value <= 0 || (draft.kind === 'percent' && value > 10000)) errors.push('Enter a positive fixed amount or a percentage no greater than 100%, with at most two decimals.');
  if (minimum === null) errors.push('Enter a valid minimum qualifying purchase, including 0.00 if none.');
  if (maximum === null || maximum <= 0) errors.push('Enter a positive maximum saving per purchase.');
  if (allocation === null || allocation <= 0) errors.push('Enter a positive fictional partner allocation.');
  if (maximum !== null && allocation !== null && maximum > allocation) errors.push('Maximum saving cannot exceed the total partner allocation.');
  if (draft.kind === 'fixed' && value !== null && maximum !== null && value !== maximum) errors.push('For this fixed-off preview, the maximum saving must equal the fixed discount.');
  if (typeof draft.partialCredit !== 'boolean') errors.push('Explicitly choose whether partial credit is permitted.');
  if (draft.contribution !== 'partner_absorbs_full_discount') errors.push('The partner must fund the full discount; reimbursement is outside this model.');
  if (!Array.isArray(draft.branchIds) || draft.branchIds.length === 0 || new Set(draft.branchIds).size !== draft.branchIds.length || draft.branchIds.some(id => !FICTIONAL_BRANCHES.some(branch => branch.id === id))) errors.push('Select one or more distinct fictional branches. Branch scope creates no staff permissions.');
  if (!Number.isSafeInteger(sequence) || sequence < 1) errors.push('Invalid local version sequence.');
  if (errors.length || value === null || minimum === null || maximum === null || allocation === null) return { ok: false, errors };
  const version = Object.freeze({
    id: `SIM-OFFER-${sequence}`, title, kind: draft.kind, value,
    purchaseBasis: draft.purchaseBasis, minimumPurchasePence: minimum, maximumSavingPence: maximum,
    partialCredit: draft.partialCredit, branchIds: Object.freeze([...draft.branchIds]), allocationPence: allocation,
    contribution: draft.contribution, approvalState: 'not_approved' as const, publicationState: 'not_published' as const,
  });
  return { ok: true, version };
}
export function publicationRefusal(version: OfferVersion | null): string {
  return version
    ? 'Publication refused: this local version has no authoritative partner/Accqui approval or server publication operation.'
    : 'Publication refused: first validate a draft; an approved server version is still required.';
}
export function offerMoney(pence: number) {
  return `£${Math.floor(pence / 100)}.${String(pence % 100).padStart(2, '0')}`;
}
