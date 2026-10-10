/** Product-policy draft only. Does not change published assent or activate the model. */
export const PLANNED_CREDIT_POLICY_STATUS = 'Planned app credit model — pending launch and policy review';
export const PLANNED_CREDIT_TERMS = {
  id: 'planned-credit',
  title: PLANNED_CREDIT_POLICY_STATUS,
  paragraphs: [
    'The proposed pound-credit model is being built for the Accqui app. Registration, rent proof, membership, balances, customer redemption and receipts are app-owned. This draft does not activate those features, replace existing accepted terms or convert or cancel an earlier award or voucher.',
    'Eligible verified rent will earn 5% credit, subject to earning limits, with one earning grant per eligible period. £1,000 of eligible rent earns £50. Credit is usable only for approved discounts at participating businesses; it cannot be withdrawn, transferred or used to pay rent and is not borrowed money.',
    'Accepted current rent will grant membership for 30 days from successful verification. Unused credit will remain visible but locked after expiry until eligible reverification. The same rent period cannot repeatedly award credit or renew membership. Accepted prepaid rent will cover its approved rental dates, with credit divided across the covered months and released monthly; applicable earning limits apply to each covered month.',
    'A participating business funds its approved discount. For example, a £20 eligible purchase with a 10% offer uses £2 credit and leaves £18 to pay directly to the business. Offer restrictions, eligible items and remaining partner allocation apply. Partial use of credit is allowed for ordinary money-off offers only when the business has approved it. No Accqui reimbursement to a business is assumed by this draft.',
    'Customers will see the purchase amount, credit used and amount payable in the app before paying. An ordinary discount needs no additional customer confirmation button; staff confirms payment before credit is consumed and actual savings are recorded. That staff report is not an independent bank-payment verification. Reserved and upcoming credit are not actual savings.',
    'One approved network welcome benefit may be used before rent verification. It needs explicit customer confirmation and a completed qualifying purchase; viewing or reserving it does not consume it. Earned one-use benefits also require customer confirmation. Loyalty campaigns need approved qualifying rules and reserved funding before activation.',
    'Authorised partner managers and Accqui support will handle corrections. An approved full void of an unfulfilled purchase restores consumed credit and reverses recorded savings without deleting the original record. Restored credit is locked if membership has expired. Partial refunds require the original item allocation and approved rules; an already delivered product benefit is not automatically reissued.',
    'Earlier points and issued vouchers retain their applicable records and terms until an explicit transition has been reviewed and communicated. This planned policy does not retrospectively adopt new terms, cancel an outstanding promise or remove any statutory rights. Final purchase, refund and transition details must be reviewed before launch.',
  ],
} as const;
export const PLANNED_CREDIT_PRIVACY = {
  id: 'planned-credit-data',
  title: 'Planned app credit records — pending launch and policy review',
  paragraphs: [
    'When the planned model is introduced, its records will include rent-verification decisions and covered periods, membership validity, available/locked/reserved/upcoming credit, scheduled monthly grants, offer-rule versions, purchase totals and eligible subtotals, checkout references, staff payment confirmations, savings and audited corrections. These are service records; a staff payment confirmation is not a bank-verified transaction.',
    'The final notice must describe the actual app permissions, authorised partner access, processors and retention for these records before launch. This draft introduces no new consent, retention period or claim of deployed deletion. Existing original-document retention and exception policies remain separately reviewed; credit and purchase records must not inherit a document-retention period by assumption.',
  ],
} as const;
export const PLANNED_CREDIT_REFUNDS = {
  id: 'planned-credit-refunds',
  title: 'Planned partner-credit corrections — pending launch and policy review',
  paragraphs: [
    'For purchases under the planned app credit model, the customer pays the participating business directly. The business handles the money paid to it under the applicable purchase terms and consumer rights. Accqui support and authorised partner managers handle the corresponding credit/savings correction. Restoring credit does not refund money paid to the business.',
    'An approved full void of an unfulfilled purchase will restore the credit used and reverse its recorded saving once, retaining the original transaction and correction. If membership has expired, restored credit remains locked until eligible reverification. Partial refunds depend on the original item allocation and approved offer rules. Product benefits already delivered are not automatically reissued.',
    'Contact support@accqui.com with the purchase reference and a short explanation, without sending private rent evidence or full payment details. The final operational rules, response process and launch availability remain to be reviewed. This draft does not change an earlier voucher or ticket condition and does not remove statutory rights.',
  ],
} as const;
