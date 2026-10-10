# Accqui decision register

## Pound-credit model — founder-approved 10 October 2026, source development only

The founder approved replacing the customer-facing points model with universal
GBP spending credit for participating partner discounts. This supersedes the
old points presentation/reference decisions for the new model, but does not
authorize production conversion, deletion of history or cancellation of an
outstanding promised voucher without a separate transition review.

- Verified rent earns 5%, capped internally at £100 per covered rent month.
  Customer-facing copy states the 5% rule and applicable earning limits without
  displaying the £100 cap. Store amounts in integer pence, not floating currency.
- Current-rent membership lasts 30 days from successful verification. Accepted
  prepaid coverage releases equal monthly portions; no full upfront credit.
- Expiry locks unspent credit; eligible reverification unlocks it. The same rent
  period cannot award credit twice or repeatedly extend membership.
- A new credit balance starts at £0. Credit is not withdrawable, transferable,
  borrowed money, or an Accqui reimbursement promise to businesses.
- Partner-funded discounts consume matching credit. A £20 eligible purchase at
  10% uses £2 credit and costs the customer £18. Record savings only on completion.
- One partner-approved welcome offer can precede verification; it requires a
  qualifying completed purchase and is not an opening credit grant.
- Ordinary discounts need no extra customer confirmation tap. Show the exact
  preview before payment; staff payment confirmation completes the transaction.
  One-use welcome/earned rewards require explicit customer consent.
- Staff enter totals/subtotals; preset item quantities are required only for
  product or bundle rules. No till integration or instalment lending is planned.
- Managers/support can correct transactions, restore credit and reverse savings
  through an audit trail. Refund/loyalty configuration preserves issued terms.
- Partner allocations and approval history remain mandatory. Unknown commercial
  restrictions and loyalty commitments stay draft, not invented configuration.

Development is parallel in isolated worktrees. Database/lifecycle belongs to
Claude; shared contracts/API integration to Codex; iOS designs/client to the
existing mobile chat. New previews must be explicitly labelled and unavailable
in production. No production deployment, migration, feature activation, mail
send or financial write is authorized by these source-development decisions.

Customer operations belong exclusively in the iOS/Android app: registration,
rent verification, membership, credit balance, offers/redemption, checkout code,
receipts and savings. Public web explains the service and directs customers to
verified app downloads; partner/admin checkout and management stay on web. The
customer web credit preview remains a development design reference only.
Event booking is excluded from the iOS/Android app and its launch acceptance.
The existing website Events product remains separate; public copy must not
imply that event tickets are booked in the app.

Initial shared contract: `docs/credit-model/build-contract.json`.

Last updated: 7 October 2026 (original-layout and official-logo clarification; older entries retain their dated scope)

Accepted decisions are changed through a reviewed pull request that explains the reason, migration and rollback. Do not silently replace them in implementation.

| ID | Decision | Status |
| --- | --- | --- |
| ACC-001 | Accqui is completely free for renters in v1. | Accepted |
| ACC-002 | The reference value is 1,000 Accqui Points ≈ £5; an individual reward may have a different disclosed rate. | Accepted |
| ACC-003 | Every points movement is represented in an append-only, auditable ledger. Cloud SQL Rewards is the financial source of truth. | Accepted |
| ACC-004 | Local partner discounts and return-visit journeys are merchant-funded and protected by explicit budgets and limits. | Accepted |
| ACC-005 | Discounted gift cards must come from authorised wholesale or API suppliers; no unsupported scraping or consumer-account purchasing. | Accepted |
| ACC-006 | Rent and promotional points come from a controlled Accqui marketing pool, with issuance and liability controls. | Accepted |
| ACC-007 | AI may personalise discovery, rank relevant places, explain activity and assist operations. AI never decides balances, eligibility, fraud outcomes or settlement. | Accepted |
| ACC-008 | Rent verification v1 uses direct evidence and asks whether rent is paid to a landlord, letting agency, friend or student accommodation. Open banking is a later enhancement. | Accepted |
| ACC-009 | International students may verify prepaid accommodation using tenancy/accommodation evidence and payment proof without requiring a partner integration. | Accepted |
| ACC-010 | The website uses Supabase Auth. Existing Firebase mobile identities require an explicit, verified account-linking bridge; email alone is insufficient. | Accepted |
| ACC-011 | Supabase stores web identity and tenant access only. It must not hold a second mutable Rewards balance. | Accepted |
| ACC-012 | Partner access is tenant-scoped and role-based. Every privileged operation rechecks user, partner, role and partner status server-side. | Accepted |
| ACC-013 | The web app calls a same-origin Rewards gateway; browsers never receive service credentials or direct Cloud SQL access. | Accepted |
| ACC-014 | Production financial writes remain behind a kill switch until staging reconciliation, authorization and rollback checks pass. | Accepted |
| ACC-015 | Apple Wallet and Google Wallet membership passes reflect server-confirmed membership and points state; the pass itself is not a financial ledger. | Accepted |
| ACC-016 | Accqui-controlled production runtimes consolidate on GCP. Web hosting moves to Cloud Run first; Supabase Auth, Postgres and Storage move through a reversible rolling migration with one authoritative writer at every stage. App stores and GitHub remain external distribution/source systems. | Accepted |
| ACC-017 | The non-financial platform production boundary is the separate `accqui-platform-production` PostgreSQL instance/database plus three private GCS data-class buckets. Provisioning and data-copy work must keep browser identity, repository, object-store and authorisation authority defaulted to Supabase until acceptance and rollback gates pass. | Accepted |

| ACC-016 | GCP is the destination for TalentOS databases and authentication. Events ticketing uses Cloud SQL PostgreSQL for events, inventory, reservations, orders, payments, tickets, admissions, audit and outbox; Cloud Run for booking, webhook and scanner services; Cloud Storage for assets; Secret Manager and service identities for credentials and signing keys. The Rewards Cloud SQL ledger remains the sole authority for points. No Events table and no second mutable points balance in Supabase. The frontend stays in TalentOS; browsers never receive database access or service credentials. Does not authorize moving existing production data or users; existing domains keep working through a phased transition. | Accepted 14 Sep 2026 |

## Homepage positioning clarification — 23 September 2026

The founder confirmed that rent rewards are points spent on eligible rewards and
event tickets, not withdrawable cash. Rent earning rates and caps are not yet set.
HOME-01 must not promise a fixed percentage, monthly award or cash payout. ACC-002
is a redemption reference, not a rent-earning rate. This clarification changes
homepage messaging only; it does not enable or change financial behavior.

## Catalogue authority clarification — 7 October 2026

Founder selected the live GCP catalogue as the single public/member source.
Confirmed Super Admin and business changes flow to public partner pages and
signed-in discovery, subject to unchanged publication/eligibility predicates.
Static launch content must never resurrect unpublished records or overwrite
current terms. Reviewed artwork and old source links bind to the server's exact
allowlisted intake reference, never a display-name match. Issued stand vouchers
retain original codes and terms; correcting Accqui artwork is not a resend or
commercial rewrite. This decision does not authorize deployment or cloud mutation.

## Rewards presentation clarification — 7 October 2026

Founder selected the existing layout with the proper official Accqui logo only.
This supersedes the subsequent mobile simplification proposal. Restore runtime
and tests to `bcc83df`, which already includes corrected voucher artwork and the
independent GCP single-source catalogue. Preserve voucher wording, codes, terms
and delivery behavior. No production deployment or email resend is authorized
by this presentation-only request.

## Open decisions

### Referral campaigns and shared grace deadline — 3 October 2026

Founder-confirmed product requirements, not production activation or funding:

- Super Admin decides each referral campaign's points amounts, caps, funded
  budget and time window; no fixed welcome/referral amount is approved here.
- A campaign has a signup closing deadline and a separate, later completion
  deadline. Friends must join before signup closes, but may finish qualifying
  during the additional grace period.
- **Everyone enrolled in that campaign has the same extended completion date.**
  Grace is not a rolling number of days from each friend's signup. Super Admin
  sets the shared date; no actual campaign dates or grace length are chosen here.
- Qualification remains verified rent plus the first business-confirmed
  redemption. Customer redemption alone is not business confirmation, payment
  verification or proof of spend.
- Implementation must bind each enrollment to its campaign terms/version,
  display both deadlines and avoid retroactively rewriting enrolled terms or
  earned awards when another campaign or rule version is published.
- Completing during grace must still satisfy trusted eligibility, current
  authorization, idempotency, caps and approved funding. Extending a completion
  deadline does not extend funding/approval authority automatically.

Existing amount/cap controls are reused. Enrollment-window binding, the shared
grace deadline and execution wiring are still implementation/acceptance work,
not live functionality. No deployment, migration, award, top-up or signup bonus
is authorized by this clarification.

### Rewards & Events policy facts confirmed — 2 October 2026

These are founder-confirmed policy inputs, not legal certification or production
publication approval. The review-labelled policy branch keeps existing published
Terms/Privacy assent and does not change Careers, auth, payments or deletion jobs.

- Incorporation certificate inspected: ACCQUI LTD, company number 17247422,
  incorporated 28 May 2026, England and Wales. Do not commit the certificate.
- Registered office supplied by the founder. Display it only in the linked
  `/legal/company-information` document, not homepage/portal/email footers or
  every policy. Keep legacy shared `LEGAL` values unchanged to avoid leaking the
  address into unrelated surfaces.
- Official ICO entry `https://ico.org.uk/ESDWebPages/Entry/ZC164267` inspected:
  ACCQUI LTD, reference ZC164267, registered 3 June 2026, expires 2 June 2027;
  address matches the founder's input. Registration is not ICO certification.
- Manual event refunds: support@accqui.com, each event's disclosed organiser
  terms, mandatory consumer rights preserved. No automated refund feature.
- Marketing: separate, unticked opt-in. Essential ticket and account messages
  are not conditional on marketing consent. A choice requires purpose-specific
  server receipts before any marketing activation; this copy update adds none.
- Original rent evidence: 12 calendar months from the final verification
  decision. Longer retention only for an active dispute, fraud investigation or
  legal requirement, with accountable review. Other data classes need their own
  schedules. This is not a blanket refusal of statutory erasure rights.
- Source audit found a 365-day default and `COALESCE(decided_at, created_at)`
  cutoff in backend `src/rent/manual-evidence.ts`, with no exception-hold
  predicate in the inspected selection. It does not yet prove 12-calendar-month,
  final-decision or hold semantics, nor production configuration. Policy release
  must wait for runtime alignment; no job or backend mutation occurred here.
- Founder confirms permission to use partner/event logos and promotional photos.
  Per-asset permission scope, provenance and attribution receipts still need
  review. The verbal confirmation is not an independent asset-rights audit.
- support@accqui.com also handles privacy requests, account deletion and
  challenges to automated rent-verification decisions.

Supplier contracts/transfers, other retention schedules, acceptance receipts and
final policy review remain open. No publication, deployment, IAM grant or actual
data deletion is authorised by these answers.

- Events v1 user brief (14 September): authorized allocation reseller; one GA type;
  200 points = £1, per-ticket price floors, no booking fee; ordinary Stripe Payments;
  Cloud Run/Cloud SQL ticketing and authoritative Rewards ledger; one active offline
  scanner. These scope requirements are recorded in `architecture/events-ticketing-v1.md`.
- Proposed successor to ACC-010: Identity Platform is the eventual destination;
  retain verified Supabase sessions and stable account IDs during a phased bridge.
  Do not treat this proposal as approval to change existing login boundaries or migrate production.
- Events O1/O2/O3: sales/finality freeze before pack preparation, post-pack revocation
  coordination, and handover requiring old-device surrender. Explicit operating-policy
  approval remains PENDING. The Figma design approval below did not cover these.
- Events ticket delivery contact: **APPROVED 18 September 2026** by the Accqui product owner.
  A narrow, named exception to the "never an email" rule on orders: the verified checkout
  recipient is stored in the Events database, in a dedicated `ticketing.order_delivery_contacts`
  record, one address per order. It was unavoidable — delivery is a background job with no
  customer session, `accqui.members` has no email column, and `external_auth_subject` is a
  one-way fingerprint, so no route to an address existed. Rewards is unchanged. This is NOT a
  member registry, a reversible identity mapping or an account-link database, and it does not
  authorise any other personal data in Events. Conditions recorded with the approval: the
  address comes from the server-verified account session and never from a browser field; it is
  written in the same transaction as its order; it is write-once, so a later account change
  never silently redirects tickets already bought; it is readable only by the worker that sends
  and writable only by the API that takes the booking; it never appears in QR payloads, offline
  packs, ordinary logs or audit payloads; and it is deleted with its order. Implementation:
  migrations 014/015 and `architecture/events-ticket-email.md`.
- Events delivery-contact retention: **PENDING.** `ON DELETE CASCADE` prevents orphans; it does
  not define how long the address is kept while the order is preserved — and orders are financial
  history that must be kept. The published retention notice (`/privacy`) names rejected
  applicants, waitlisted applicants, contributors, research data, audit logs and Rewards records;
  **a ticket delivery contact falls under none of them**, and the nearest precedent (Rewards
  ledger and voucher records) is itself recorded there as awaiting confirmation. No period is
  invented here. What the schema guarantees meanwhile: nothing holds a foreign key to a contact,
  so a future policy can delete or anonymise the address **without touching the order, its
  amounts or its payment record** — proved by test. Until a period is approved, contacts persist
  with their orders.
- Events ticket email sender domain: **CONFIRMED 19 September 2026** by the Accqui product
  owner, who reports Resend → Domains showing **`mail.accqui.com` as Verified**. This resolves a
  contradiction in the repository: `DEPLOY.md` still listed `onboarding@resend.dev` "until
  accqui.com is verified" while the admin screen claimed `mail.accqui.com` was verified. The
  admin screen was right; `DEPLOY.md` was stale and is corrected.
  **The sending address must be on that subdomain.** `RESEND_FROM_EMAIL` has a code default of
  `hello@accqui.com` — the apex, which is NOT what was verified — so leaving it unset would send
  from an unverified domain. It must be set explicitly, e.g. `Accqui <hello@mail.accqui.com>`.
  Replies already route to the monitored `hello@accqui.com` mailbox.
  Note what is confirmed: the DOMAIN. Nothing here enables general ticket email, which stays
  behind `EVENTS_MAIL_ENABLED` and `EVENTS_MAIL_TRANSPORT`.
- Events ticket email test send: **AUTHORISED 19 September 2026**, exactly once, to
  `ola@accqui.com` only, with the `[TEST]` subject prefix retained. Not authority to send to
  anybody else and not authority to enable general sending.
  **PERFORMED 19 September 2026, and it arrived.** One message, from
  `Accqui <hello@mail.accqui.com>`, to `ola@accqui.com`, subject
  `[TEST] Your tickets for Leicester Jazz Nights: Opening Set`, delivered to the inbox (not
  spam), reported by the product owner with a screenshot. The Accqui lockup, the ticket
  panel, the references, the My tickets button and the `ola@accqui.com` support line all
  rendered. **The authorisation is now SPENT**; the script must not be run again without a
  fresh decision.
  **What this proves, exactly: RENDERING AND TRANSPORT.** That Resend accepts mail from the
  verified subdomain, that SPF/DKIM/DMARC align in practice, that the message reaches an
  inbox, and that the template renders in a real client. **It proves nothing about ticket
  delivery**: the send was made by `scripts/send-one-ticket-test-email.mjs`, which enters the
  path at the provider call and skips the worker, the order, `order_delivery_contacts`, the
  `ticket_deliveries` records, the internal route, suppression and the idempotency key. The
  details in the message are hand-written constants; no such order exists, and the My tickets
  link is the production URL, which has no order to show. An end-to-end delivery test is a
  separate, still-unapproved send.
- Events ticket email **end-to-end delivery test: PERFORMED 20 September 2026**, one message,
  for order `6bf3ed73-0a6e-4170-8aec-76a6f290def3` only. It went the whole way this time:
  a real local order, its stored delivery contact, the worker's own code, the internal route,
  the suppression check and Resend. Provider message id
  `01a0bbf0-8110-771c-a3f6-bb75a4810a29`; `ticket_deliveries` `ACCEPTED` with `accepted_at`
  set, `delivered_at` NULL (there is no webhook, so `DELIVERED` is still never claimed);
  exactly one `email_sends` row, `sent`, carrying the SAME id and `events_order` /
  that order id. **The authorisation is SPENT.** Asked to deliver again — twice, directly and
  through the still-queued outbox item, with the provider key live — it answered
  `already_delivered`, made **zero** mailer calls and produced no second log row.
  Sending was disabled again immediately afterwards and the key removed from the process.
- **Ticket-link defect, found by the owner following the emailed link (20 September 2026).**
  `/app/events/tickets` answers **500 "We could not load this page"** when there is no usable
  session — both signed out entirely and with a session that cannot be verified. It does not
  send the customer to sign in. This is the one link a ticket email exists to carry, so the
  first thing a customer does with it on a new device or an expired session is hit a generic
  error. `CustomerSessionRequired` is raised in `customerHeaders()` and is not caught by the
  page. **Not fixed here** — recorded for its own increment.
- Ticket email Reply-To: **ola@accqui.com**, decided 19 September 2026. The `events-tickets`
  body tells the reader to email `ola@accqui.com` about a booking, refund or cancellation, so
  a reply must land there. Every other template keeps the `hello@accqui.com` default. This is
  a per-template override in the registry, not a change of default.
- Events Figma design: **APPROVED 14 September 2026** by the Accqui product owner,
  recorded in `docs/design/events-ticketing-v1-figma.json`. The approved design includes
  Accqui's official logo assets and route-scoped `My tickets` visibility. Visual design
  only — not deployment, migration, live payments, production financial writes, a merge,
  or O1/O2/O3.
- Events clickable customer walkthrough: **APPROVED 15 September 2026** by the Accqui
  product owner (<https://claude.ai/artifact/X3tGjXLG7NnC5zfQVxHF5s>). Customer visuals and
  interactions only — not simulated financial behaviour, deployment, migration or merging.
- Events Rewards points contract: an order-scoped hold/release/redeem/reverse API does
  NOT exist on any `accqui-mobile` branch (verified 14 September 2026 across `main` and
  PRs #1–4; re-verified 15 September 2026). The existing reservation is
  offer-and-voucher-scoped and must not be reused for Events — the five-minutely
  `/internal/redemptions/expire` sweeper would release an Events hold on a timer, which is
  the one behaviour the finality rule forbids.
  A contract-only proposal is now drafted at `nojendraola/accqui-mobile` PR #5
  (`docs/cto/EVENTS_POINTS_API_V1.md`). **It is a proposal, not an endpoint.** Acceptance,
  and who builds and owns the API, remain OPEN.
  Events orders and reservations DID proceed, against an explicit development Rewards
  adapter that refuses to run in production — superseding the earlier note that they could
  not start until the contract was settled.
- Events payment methods: **card only, and the list is a code constant.** Stripe's
  delayed-notification methods (Bacs, SEPA, Pay by Bank, bank transfers, Konbini, OXXO,
  Boleto) take days to a definitive outcome. Inventory is scarce and a hold is never
  released by a timer, so one of those would hold a seat and a member's points for up to a
  fortnight. `automatic_payment_methods` is deliberately NOT used: it would let a Stripe
  Dashboard toggle attach a multi-day settlement to a reservation with no code change.
  BNPL (Klarna, Clearpay) is excluded until the cancellation workflow exists, because its
  refunds and disputes run through the provider's own flow.
- Events payment capture: **automatic, not manual.** Manual capture adds a
  `requires_capture` state and an authorisation that expires on Stripe's clock; the
  reservation model already has one definitive-outcome rule and does not need a second
  timer inside it.
- Events payment provider: **DECIDED — Accqui's regular Stripe Payments account, NOT
  Stripe Connect.** Accqui is the merchant of record for ticket sales; there is no
  connected-account split to a venue or promoter. Test mode only until separately
  authorized. This supersedes the earlier "payment provider undecided" entry, and with it
  the framing of `EVENTS_PAYMENT_MINIMUM_PENCE` as a placeholder for an unknown provider —
  the provider is known, so the figure is now Stripe's published minimum for the currency.
- Events zero-cash orders: **remain UNAVAILABLE.** An order that would cost nothing is
  refused with `zero_cash_unsupported`. Still a separate question from the provider
  minimum, which is why the two refusals stay distinct.
- Events cancellation (SUPERSEDED 16 September 2026 by "Events refunds and cancellations"
  below: no cancellation feature is built; requests are handled manually): the requirement
  was recorded as **established** — a staff-controlled event
  cancellation must eventually coordinate cash refunds, points reversals and ticket
  invalidation, preserving financial history. The detailed workflow is not implemented and
  is not in the payments increment. What is no longer open is *whether* it is needed.
- Events unknown payment outcomes: **holds are retained until safely reconciled.** An SLA
  may trigger escalation to a person, and must NEVER automatically release payable
  inventory or points. Escalation is a notification, not a release; this is now a settled
  rule rather than an open question about how long to wait.
- Events points affordability: an earlier finding that the Rewards ledger does not
  encumber held points was WRONG and is WITHDRAWN. `accqui.member_point_balances
  .available_points` has subtracted pending debits since accqui-mobile migration 006, and
  an existing integration test pins it. The error came from measuring a local database
  rebuilt from only part of the migration chain, which reproduced a superseded schema. No
  `spendable_points` column is needed and none will be added.
- Events shared-balance behaviour: **APPROVED 15 September 2026** by the Accqui product
  owner. An active website Events hold reduces points available to spend everywhere,
  including in the mobile app, because there is one ledger. `confirmed`, `pending` and
  `available` stay separately reported so a held point is distinguishable from a spent one.
  No second mutable balance.
- Events purchase quantity: **NO per-person / per-account ticket cap — DECIDED 16 September
  2026 by the Accqui product owner, superseding the purchase-limit requirement in the original
  brief.** A customer may buy up to Accqui's remaining allocation for the event. Transactional
  inventory enforcement and overselling protection are unchanged (the conditional inventory
  UPDATE and `held + committed <= allocation`). Removed by forward migration 009 from the
  schema, the published view, staff validation (`maxPerAccount` is refused with an explanation)
  and the customer UI; the per-order cap of 50 that would otherwise have stood in for it was
  widened to the existing allocation bound. See `architecture/events-quantity-and-points.md`.
- Events refunds and cancellations: **NO FEATURE (scope correction, 16 September 2026).** Do not
  build any customer or staff refund or cancellation feature, interface, workflow or automation.
  Requests are handled MANUALLY. Customer-facing pages and the ticket email say only: "For
  refund or cancellation requests, please email ola@accqui.com." (address confirmed by the
  product owner). No eligibility, amount or timeline is promised.
  - Manual handling must still coordinate cash (Stripe), points (Rewards) and the ticket.
  - `architecture/events-refunds-proposal.md` is DEFERRED; its policy questions are not requested
    and not blockers.
  - Stripe refund and dispute events are escalated to the attention queue only. Escalation is not
    handling.
  - NOT affected, and preserved: checkout safety. That covers failed-payment handling, duplicate
    prevention, payment reconciliation, and safe release of unpaid reservations.
- Events offline scanning (confirmed by the product owner, 16 September 2026):
  - **One active offline scanning device per event.** No separate one-entrance restriction.
  - **No silent failover, and no emergency takeover** based only on a supervisor's remote approval
    when the old phone is lost, unreachable or unsynchronised. A server cannot immediately disable
    a disconnected phone.
  - **Normal handover:** synchronise admissions, resolve conflicts, disable the old scanner locally
    and surrender its authority, then prepare the replacement. Otherwise pause digital admission
    and escalate.
  - **Server-recorded vs scanner-acknowledged:** a ticket change recorded on the server is distinct
    from the same change acknowledged by the scanner. Never claim an offline phone immediately
    learns a change.
  - **Checkout deadline:** triggers payment reconciliation, never automatic release of inventory or
    points while payment may still complete. Unresolved payments cannot be bypassed by excluding
    orders from a pack.
  - **Still PENDING approval:** sales cutoff, checkout window, earliest pack preparation and pack
    expiry values (`architecture/events-scanner-operating-policies.md` on the scanner branches).
    Development uses explicit development-only timing configuration (17 September 2026, #50).
  - **Final pack preparation** requires sales closure and resolution of relevant payment and
    fulfilment work; unresolved orders are never silently excluded.
  - **No successful admission is displayed before the scan is durably saved** on the device.
  - **Recorded limitation (17 September 2026):** a manual cash refund alone does NOT change ticket
    validity; the offline pack keeps listing the ticket as admissible. The manual admission procedure
    for refunded tickets will be resolved before live use, and must not become a refund or
    cancellation feature.
  - **Resolved (23 September 2026, product owner): "not valid for entry".** After a manual refund
    (or a dispute), an Events administrator marks the individual ticket NOT VALID FOR ENTRY, with a
    required note saying why. That is all it does: no money, no points, no seat, no reinstatement,
    and nothing automatic — Stripe refund and dispute events still only escalate. The record is
    insert-only (migration 017, `ticketing.ticket_entry_revocations`; tickets stay immutable). The
    next door pack leaves the ticket out. Until the door phone has ACKNOWLEDGED a pack without it,
    the order page and pack readiness warn — preparing a new pack alone does not clear the warning,
    because the server record and the phone's copy are different things. The customer's My
    tickets says the ticket is not valid for entry and stops showing its code, but that is not
    what stops it: a screenshot of the code scans like the code, so only the pack does.
- Events is WEBSITE-ONLY. Mobile client screens, navigation and client code are not
  modified. The shared Rewards backend in accqui-mobile gains order-scoped points
  operations; the mobile app consumes the same balance it always did.
- Events event price freeze (PR #34, migration 001): the restriction that `minimum_pence`
  could not change after publication was introduced by the implementer, **was not
  approved**, and is REMOVED by migration 002. The freeze the product requires is on
  ACCEPTED per-ticket pricing, which now lives on `ticketing.order_lines` (immutable by
  trigger). A price change bumps `pricing_version`; a stale quote is refused
  `409 pricing_changed` rather than repriced. `minimum_pence <= regular_pence` stays,
  because it is arithmetic rather than policy.
- Events reservation finality: inventory is NEVER released because a reservation window
  expired. Release requires a stated reason with evidence, is refused at any age while a
  payment attempt is open, and an unknown provider outcome leaves the hold in place and
  escalated. Recorded in `architecture/events-orders-reservations.md` and enforced by
  database CHECK as well as by code.
- Events zero-cash policy: still UNDECIDED. Options A/B/C are in
  `architecture/events-cloud-sql.md`, now stated separately from payment-provider minimum
  amounts — a positive price floor is NOT automatically a chargeable amount. Zero-cash
  orders are explicitly refused (`zero_cash_unsupported`) in development until settled, and
  an unchargeably small positive amount is a DIFFERENT refusal (`below_payment_minimum`)
  measured against a documented development placeholder, not a provider fact.
- Events refunds on cancellation: an event with committed orders has NO refund or
  points-reversal behaviour, and none is to be built (see "Events refunds and cancellations").
  Handled manually.

- Final Supabase-to-Rewards identity assertion mechanism and existing Firebase account migration sequence.
- Identity Platform session-grace duration and the controlled cohort used to prove bcrypt and Google-provider imports.
- Production maintenance window and the direct Supabase export method; temporary database access currently requires SSL enforcement.
- Launch gift-card supplier and commercial rates.
- Exact v1 rent-award limits, evidence retention period and manual-review service level.
- Whether Samsung Wallet is included at launch or follows Apple and Google Wallet support.
