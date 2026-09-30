# Accqui renter club — integration plan

Status: implementation in progress; not release evidence.

## Confirmed product rules

The founder confirmed on 30 September 2026 that every offer redemption requires
verified rent. A standard partner offer costs zero points after that eligibility
check. Rent earns one point per whole verified £1, capped at 1,500 per member per
rent month, once per month, through the existing deterministic evidence and
funded ledger pipeline. Accepted points are immediately spendable. Open banking
is not part of this launch. A document upload alone is not verification.

Users remain free. Careers, Property AI, Move-In, banking and mobile clients are
outside this change. Rewards uses its existing GCP identity, Cloud SQL and GCS
boundaries. The selected premium Accqui card is membership, not a payment card.

## Audit and reuse

Reuse the member session/gateway, public catalogue, automated rent evidence,
earning rules, funded points ledger, partner permissions, audited offer editing,
GCP messaging and the daily admin workspace. The daily workspace is already in
web PR #157 and API PR #50; do not implement a second dashboard.

The existing positive-point voucher flow cannot represent a free customer
activation: it always creates a negative ledger reservation and requires staff
code validation. Offers Desk is a separate recipient/voucher distribution tool;
it is not member redemption history. Existing visit campaigns must not be
presented as fully implemented business loyalty or referral awards.

## Delivery sequence

1. **Standard offers:** a separate durable zero-point activation record, verified
   rent gate, frozen terms, atomic use limits, replay protection and a live
   customer confirmation. Returning users: open offer → Redeem → confirm staff
   are ready. Existing priced rewards retain their points and fulfilment model.
2. **Business outcome reporting:** an authorised business can confirm a benefit
   was honoured. Keep activation and merchant confirmation distinct. Optional
   customer spending ranges are declared, never verified transaction amounts.
3. **Card and retention:** connect actual membership/ledger state to the selected
   card; business-specific progress uses only agreed qualifying activity and
   supplied rewards. The card never authorises a ledger debit.
4. **Acquisition:** build attribution only. No welcome or referral awards;
   their amounts and caps will be decided separately by the founder. Awards need
   final amounts, qualification rules, caps and funded budgets before award activation. Do not
   silently adopt the suggested 100/300-point amounts.
5. **Commercial platform:** subscription pricing, promoted listings and monthly
   renter perks remain inactive until commercial agreement and supply exist.

## Reporting and claims

Report customer activations, merchant-confirmed benefits, unique participating
members and recorded repeat use separately. A first recorded Accqui visit is
not necessarily a first-time customer. Do not claim verified revenue or savings
from an activation or spending range. Do not advertise guaranteed 5–10% rent
cashback. Points, offer savings and actual cash are different things.

## Acceptance and rollout

New paths are default-off until database, API and web acceptance pass. Verify
unverified rent refusal, verified renter with zero points, cross-member and
cross-business isolation, stale offers, caps under concurrency, idempotent replay,
account closure, expired live screens, merchant confirmation and unchanged
ledger totals. Run mobile browser, keyboard/reduced-motion, build and security
checks. Use fresh immutable images built from pushed, reviewed source; preserve
the shared API startup contract and Events capabilities. Stage first, then dark
production checks and traffic promotion only after acceptance. No new reward
funding, merchant terms or referral quantities are implied by deployment.

Rollback disables the new club feature and restores the previous pinned images;
retain additive records and audit history. Never delete or rewrite historical
ledger entries. Record exact commits, image digests, revisions and test evidence
in a separate release record; this plan must not be used as proof of completion.

## Existing constraints requiring explicit reconciliation

The founder explicitly approved removing the 3,000-point lifetime pilot ceiling
on 30 September. The controlled renter-club capability enables that removal;
default-off candidates and rollback retain the previous processor behaviour.
The 1,500-point monthly cap, once-per-month rule and funded pool remain.
Current automated evidence only supports
self-paid current/previous-month rent with a same-month payment; sponsored and
prepaid rent must not be silently promised as supported.

The founder confirmed that already-issued stand vouchers keep their original
terms. A fixed server-owned issue boundary of 2026-09-30T20:00:08.000Z preserves
those passes; later-issued vouchers require rent verification. Invalid or absent
issue times do not receive the exception. No accepted voucher is revoked and
previously distributed email/PDF/paper passes are not represented as revoked.

Public showcase data remains descriptive. The authoritative live offer must
exist in Cloud SQL with agreed terms, limits and funding attestation. Do not
convert priced rewards or create commercial attestations merely to make a
public card redeemable. Accepted standard offers have a null points cost; a
positive cost remains an existing points reward.
