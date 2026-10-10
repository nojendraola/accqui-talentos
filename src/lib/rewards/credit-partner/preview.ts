/** Local fictional fixture only. This module never prices or completes a live purchase. */
export const DEMO_CODE = 'DEMO-4827';
export function isCreditPartnerPreviewEnabled(environment: { NODE_ENV?: string; ACCQUI_CREDIT_MODEL_PREVIEW?: string }) {
  return environment.NODE_ENV !== 'production' && environment.ACCQUI_CREDIT_MODEL_PREVIEW === 'true';
}
export function parsePreviewPence(raw: string): number | null {
  if (!/^(0|[1-9]\d{0,3})(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
export type DemoQuote = {
  reference: string; revision: number; eligiblePence: number; excludedPence: number;
  totalPence: number; savingPence: number; payablePence: number;
  requiresCustomerConsent: false;
};
export type PreviewState = {
  code: string; eligible: string; excluded: string; revision: number; attempt: number;
  status: 'entry' | 'preview' | 'completed' | 'cancelled' | 'corrected';
  quote: DemoQuote | null; receipt: DemoQuote | null; message: string;
};
export const initialPreviewState: PreviewState = {
  code: DEMO_CODE, eligible: '20.00', excluded: '0.00', revision: 0, attempt: 1,
  status: 'entry', quote: null, receipt: null, message: '',
};
export type PreviewAction =
  | { type: 'edit'; field: 'code' | 'eligible' | 'excluded'; value: string }
  | { type: 'preview' }
  | { type: 'complete'; reference: string; revision: number }
  | { type: 'cancel' }
  | { type: 'correct' }
  | { type: 'reset' };
export function previewReducer(state: PreviewState, action: PreviewAction): PreviewState {
  if (action.type === 'reset') return { ...initialPreviewState, attempt: state.attempt + 1, revision: state.revision + 1 };
  if (action.type === 'edit') {
    if (state.status === 'completed' || state.status === 'corrected' || state.status === 'cancelled') return state;
    return { ...state, [action.field]: action.value, revision: state.revision + 1, status: 'entry', quote: null, message: 'Purchase changed. Create a fresh preview before confirming.' };
  }
  if (action.type === 'cancel') {
    if (state.status === 'completed' || state.status === 'corrected') return state;
    return { ...state, status: 'cancelled', quote: null, message: 'Simulation cancelled. No credit was used.' };
  }
  if (action.type === 'correct') {
    if (state.status !== 'completed' || !state.receipt) return state;
    return { ...state, status: 'corrected', message: 'Simulated correction: credit restored and saving reversed. Original receipt retained below.' };
  }
  if (action.type === 'complete') {
    if (state.status !== 'preview' || !state.quote || state.quote.reference !== action.reference || state.quote.revision !== action.revision || state.revision !== action.revision) return state;
    return { ...state, status: 'completed', receipt: state.quote, message: 'Simulation complete. No real payment, credit or saving was recorded.' };
  }
  if (state.status !== 'entry' && state.status !== 'preview') return state;
  const eligiblePence = parsePreviewPence(state.eligible);
  const excludedPence = parsePreviewPence(state.excluded);
  if (state.code !== DEMO_CODE || eligiblePence === null || excludedPence === null || eligiblePence === 0) {
    return { ...state, status: 'entry', quote: null, message: 'Use the fictional code DEMO-4827 and valid pound amounts with at most two decimal places. Eligible amount must exceed £0.' };
  }
  // Display arithmetic for the single agreed synthetic 10% fixture, not an offer engine.
  const savingPence = Math.floor(eligiblePence / 10);
  if (savingPence === 0 || savingPence > 5000) return { ...state, status: 'entry', quote: null, message: 'This fixture supports savings from £0.01 to its fictional £50 credit balance.' };
  const totalPence = eligiblePence + excludedPence;
  return { ...state, status: 'preview', message: '', quote: {
    reference: `SIM-${state.attempt}-${state.revision}`, revision: state.revision,
    eligiblePence, excludedPence, totalPence, savingPence, payablePence: totalPence - savingPence, requiresCustomerConsent: false,
  } };
}
export function previewMoney(pence: number) {
  return `£${Math.floor(pence / 100)}.${String(pence % 100).padStart(2, '0')}`;
}
