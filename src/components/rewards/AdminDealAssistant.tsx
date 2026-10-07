"use client";

import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Sparkles, AlertCircle } from "lucide-react";
import { analyseAdminDeal, type AdminDealAssistantState } from "@/app/admin/rewards/deal-assistant-actions";
import { saveAdminOffer } from "@/app/admin/rewards/operations-actions";
import { AdminCatalogueForm } from "@/components/rewards/AdminCatalogueForm";
import { AdminSaveButton } from "@/components/rewards/AdminBusinessDirectory";

const initialState: AdminDealAssistantState = { status: "idle", code: "idle", message: "" };
const adminFormClass = "mt-5 grid gap-5 [&_label]:grid [&_label]:gap-2 [&_label]:text-xs [&_label]:font-semibold [&_input:not([type=hidden]):not([type=checkbox])]:min-h-11 [&_input:not([type=hidden]):not([type=checkbox])]:w-full [&_input:not([type=hidden]):not([type=checkbox])]:rounded-xl [&_input:not([type=hidden]):not([type=checkbox])]:border [&_input:not([type=hidden]):not([type=checkbox])]:border-[#0f111e]/15 [&_input:not([type=hidden]):not([type=checkbox])]:bg-white [&_input:not([type=hidden]):not([type=checkbox])]:px-3 [&_input]:font-normal [&_select]:min-h-11 [&_select]:w-full [&_select]:rounded-xl [&_select]:border [&_select]:border-[#0f111e]/15 [&_select]:bg-white [&_select]:px-3 [&_select]:font-normal [&_textarea]:w-full [&_textarea]:rounded-xl [&_textarea]:border [&_textarea]:border-[#0f111e]/15 [&_textarea]:bg-white [&_textarea]:p-3 [&_textarea]:font-normal [&_small]:font-normal [&_fieldset]:min-w-0";

function ReviewField({ label, value, children }: { label: string; value: unknown; children: ReactNode }) {
  return <label>{label}{children}<small className={value === null ? "text-amber-800" : "rw-muted"}>{value === null ? "Missing from agreement · confirm this detail" : "AI suggestion · check against the agreement"}</small></label>;
}

export function AdminDealAssistant({ businessId, businessName, enabled = true }: { businessId: string; businessName: string; enabled?: boolean }) {
  const [rawDeal, setRawDeal] = useState("");
  const [state, action, pending] = useActionState(analyseAdminDeal, initialState);
  const formId = useId();
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const draft = state.businessId === businessId && state.sourceText === rawDeal.trim() ? state.draft : undefined;
  const [offerType, setOfferType] = useState<string | null>(null);
  const type = offerType ?? draft?.type ?? "";
  const terms = draft ? [draft.terms, draft.eligibleDays?.length ? "Eligible days: " + draft.eligibleDays.join(", ") + "." : null].filter(Boolean).join("\n\n") : "";
  useEffect(() => {
    if (!pending && enabled && draft && state.idempotencyKey) reviewRef.current?.focus();
  }, [draft, state.idempotencyKey, pending, enabled]);

  return <section id="ai-assistant" className="rw-panel mt-6 scroll-mt-6 p-5 sm:p-6" aria-labelledby={formId + "-title"}>
    <div className="flex items-start gap-4"><Sparkles size={24} className="shrink-0 text-[#355cff]" aria-hidden /><div><p className="rw-kicker">AI offer assistant · {businessName}</p><h2 id={formId + "-title"} className="mt-2 text-xl font-semibold">Turn an agreement into a reviewed draft</h2><p className="rw-muted mt-2 max-w-2xl text-sm leading-6">Paste the agreed deal. AI organises the details for your review. You confirm the fields, then create a private draft. Points pricing and funding are set separately in the business editor.</p></div></div>
    {!enabled ? <p className="rw-muted mt-5 rounded-xl bg-[#f8f6f0] p-4 text-sm" role="status">The AI offer assistant is switched off in this environment.</p> : <form action={action} onSubmit={() => setOfferType(null)} className={adminFormClass}>
      <input type="hidden" name="partnerId" value={businessId} />
      <label htmlFor={formId + "-agreement"}>What did you agree with {businessName}?<textarea id={formId + "-agreement"} name="rawDeal" rows={5} minLength={10} maxLength={5000} required value={rawDeal} onChange={(event) => { setRawDeal(event.target.value); setOfferType(null); }} disabled={pending} placeholder="Paste the benefit, dates, eligible days, exclusions and agreed limits…" /></label>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="rw-muted max-w-xl text-xs">Include only the deal terms; omit personal information, payment details and confidential data.</p><button type="submit" className="rw-button" disabled={pending || rawDeal.trim().length < 10}><Sparkles size={16} aria-hidden />{pending ? "Analysing agreement…" : "Analyse agreement"}</button></div>
    </form>}
    {state.status === "error" ? <div role="alert" className="mt-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"><AlertCircle size={18} aria-hidden /><p>{state.message}</p></div> : null}
    {state.status === "success" && !draft ? <p role="status" className="rw-muted mt-4 text-sm">The agreement changed. Analyse it again to prepare a current review.</p> : null}
    <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{!pending && enabled && draft && state.idempotencyKey ? "Analysis ready. Review the suggested details before creating a private draft." : ""}</p>
    {!pending && enabled && draft && state.idempotencyKey ? <div className="mt-6 border-t border-[#0f111e]/10 pt-6">
      <p className="rw-kicker">Step 2 · Human review</p><h3 ref={reviewRef} tabIndex={-1} className="mt-2 text-lg font-semibold">Check the details, then create a draft</h3><p className="rw-muted mt-2 text-sm">Suggestions are editable. Unknown details stay blank for you to confirm with the business.</p>
      {draft.warnings.length ? <div role="status" className="mt-4 rounded-xl bg-[#f8f6f0] p-4"><h4 className="text-sm font-semibold">Clarify before saving</h4><ul className="rw-muted mt-2 list-disc space-y-1 pl-5 text-sm">{draft.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div> : null}
      <AdminCatalogueForm key={state.idempotencyKey} save={saveAdminOffer} className={adminFormClass}>
        <input type="hidden" name="partnerId" value={businessId} /><input type="hidden" name="idempotencyKey" value={state.idempotencyKey} /><input type="hidden" name="status" value="draft" />
        <fieldset><legend className="mb-4 text-sm font-semibold">Customer benefit</legend><div className="grid gap-4 sm:grid-cols-2">
          <ReviewField label="Offer title" value={draft.title}><input name="title" required maxLength={200} defaultValue={draft.title ?? ""} /></ReviewField>
          <ReviewField label="Offer type" value={draft.type}><select name="type" required value={type} onChange={(event) => setOfferType(event.target.value)}><option value="">Choose the agreed type</option><option value="discount">Percentage discount</option><option value="points_bonus">Points bonus</option><option value="cashback">Cashback</option><option value="gift">Gift or free item</option></select></ReviewField>
          {type === "discount" ? <ReviewField label="Discount %" value={draft.discountPercent}><input name="discountPercent" type="number" required min="1" max="100" defaultValue={draft.discountPercent ?? ""} /></ReviewField> : null}
          {type === "points_bonus" ? <ReviewField label="Bonus points" value={draft.pointsBonus}><input name="pointsBonus" type="number" required min="1" max="1000000" defaultValue={draft.pointsBonus ?? ""} /></ReviewField> : null}
          {type === "cashback" ? <ReviewField label="Cashback (pence)" value={draft.cashbackPence}><input name="cashbackPence" type="number" required min="1" max="1000000" defaultValue={draft.cashbackPence ?? ""} /></ReviewField> : null}
        </div><div className="mt-4"><ReviewField label="Customer description" value={draft.description}><textarea name="description" maxLength={2000} rows={3} defaultValue={draft.description ?? ""} /></ReviewField></div></fieldset>
        <fieldset className="border-t border-[#0f111e]/10 pt-4"><legend className="mb-4 text-sm font-semibold">Dates & redemption rules</legend><div className="grid gap-4 sm:grid-cols-2">
          <ReviewField label="Valid from" value={draft.validFrom}><input name="validFrom" type="date" required defaultValue={draft.validFrom ?? ""} /></ReviewField>
          <ReviewField label="Valid to" value={draft.validTo}><input name="validTo" type="date" required defaultValue={draft.validTo ?? ""} /></ReviewField>
          <ReviewField label="Maximum total redemptions" value={draft.maxRedemptions}><input name="maxRedemptions" type="number" min="1" max="10000000" defaultValue={draft.maxRedemptions ?? ""} /></ReviewField>
          <ReviewField label="Uses per member" value={draft.redemptionLimitPerMember}><input name="redemptionLimitPerMember" type="number" min="1" max="100" required defaultValue={draft.redemptionLimitPerMember ?? ""} /></ReviewField>
          <ReviewField label="Voucher validity (minutes)" value={draft.voucherValidityMinutes}><input name="voucherValidityMinutes" type="number" min="2" max="60" required defaultValue={draft.voucherValidityMinutes ?? ""} /></ReviewField>
        </div></fieldset>
        <ReviewField label="Terms & restrictions (including eligible days)" value={draft.terms}><textarea name="terms" maxLength={4000} rows={5} defaultValue={terms} /></ReviewField>
        <label className="!flex !items-start rounded-xl bg-[#f8f6f0] p-4"><input type="checkbox" required className="mt-1" />I have checked the benefit, dates, limits and terms against the business agreement.</label>
        <p className="rw-muted text-xs">Creating this draft does not publish it or approve funding. Finish points pricing and funding in the business editor.</p>
        <AdminSaveButton>Create reviewed draft</AdminSaveButton>
      </AdminCatalogueForm>
    </div> : null}
  </section>;
}
