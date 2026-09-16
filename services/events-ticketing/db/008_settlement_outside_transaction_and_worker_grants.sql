-- Events ticketing — 008: settlement without a network call inside a
-- transaction, a recorded points redemption, and the worker's real privileges.
--
-- ── 1. WHY `REDEEMED` ───────────────────────────────────────────────────────
-- `markPaid` used to call Rewards `redeem` INSIDE the transaction that holds the
-- order row lock and moves inventory. A slow or hanging Rewards call then held a
-- row lock on the order (and blocked every concurrent buyer of that event on the
-- inventory row) for as long as Rewards took. It also violated the contract's
-- rule: no external call inside the SQL lock transaction.
--
-- Settlement is now three steps, and only the middle one leaves the database:
--
--   (tx)  inventory held -> committed, order PAID          (cash was verified)
--   (net) Rewards redeem, idempotent on the hold
--   (tx)  points_hold_status HELD -> REDEEMED
--
-- A crash between any two steps is recoverable from the row: PAID with HELD
-- means "redeem still owed", and the SETTLE_ORDER item is retried until it is
-- REDEEMED. That state therefore has to be REPRESENTABLE, which is what the new
-- value is for. It also gives the database — not only a Rewards call — a fact
-- ticket issuance can require.
--
-- ── 2. WHY THE WORKER GRANTS ────────────────────────────────────────────────
-- `ticketing_worker` was granted SELECT only on orders, inventory, the outbox
-- and the ticket tables, yet the worker process settles orders, completes and
-- reconciles points holds, issues tickets and records deliveries. Run as that
-- role, it could do none of it. Grants below are derived from the statements in
-- orders.js / payments.js / tickets.js that the worker's outbox kinds reach,
-- column-scoped where UPDATE is needed, and nothing the worker does not do:
-- no event administration, no reservations, no payment intents or webhook log,
-- and no UPDATE or DELETE on tickets, issuances or keys.
--
-- Additive; no data is rewritten.

begin;

-- ── points_hold_status gains REDEEMED ───────────────────────────────────────
alter table ticketing.orders drop constraint if exists orders_points_hold_status_check;
alter table ticketing.orders
  add constraint orders_points_hold_status_check
    check (points_hold_status in ('NOT_REQUIRED','PENDING','HELD','FAILED','REDEEMED'));

alter table ticketing.orders drop constraint if exists orders_points_hold_coherent;
alter table ticketing.orders
  add constraint orders_points_hold_coherent check (
    (points_applied = 0 and points_hold_status = 'NOT_REQUIRED' and points_hold_ref is null)
    or (points_applied > 0 and points_hold_status in ('PENDING','FAILED') and points_hold_ref is null)
    or (points_applied > 0 and points_hold_status in ('HELD','REDEEMED') and points_hold_ref is not null)
  );

alter table ticketing.orders drop constraint if exists orders_payable_needs_points_held;
alter table ticketing.orders
  add constraint orders_payable_needs_points_held check (
    status not in ('PENDING_PAYMENT','PAID','REFUNDED')
    or points_hold_status in ('NOT_REQUIRED','HELD','REDEEMED')
  );

-- Points are only ever redeemed for money that was taken.
alter table ticketing.orders drop constraint if exists orders_redeemed_only_when_paid;
alter table ticketing.orders
  add constraint orders_redeemed_only_when_paid check (
    points_hold_status <> 'REDEEMED' or status in ('PAID','REFUNDED')
  );

-- REDEEMED is one-way. A redemption is undone by a REVERSAL (refunds, not
-- built), never by rewriting this column.
create or replace function ticketing.guard_points_hold_redeemed()
returns trigger
language plpgsql
as $$
begin
  if old.points_hold_status = 'REDEEMED' and new.points_hold_status <> 'REDEEMED' then
    raise exception 'a redeemed points hold cannot change status'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists orders_points_redeemed_guard on ticketing.orders;
create trigger orders_points_redeemed_guard
  before update of points_hold_status on ticketing.orders
  for each row execute function ticketing.guard_points_hold_redeemed();

-- ── Issuance now also requires the RECORDED redemption ──────────────────────
-- Same function as 007, with one added condition: a points-discounted order's
-- row must say REDEEMED. The issuer still asks Rewards as well.
create or replace function ticketing.guard_ticket_issuance()
returns trigger
language plpgsql
as $$
declare
  o  record;
  pi record;
  k  record;
begin
  select id, status, quantity, payable_pence, points_applied, points_hold_ref, points_hold_status
    into o from ticketing.orders where id = new.order_id for update;
  if not found or o.status <> 'PAID' then
    raise exception 'tickets may only be issued for a PAID order'
      using errcode = 'check_violation';
  end if;

  select id, order_id, status, amount_received_pence
    into pi from ticketing.payment_intents where id = new.payment_intent_id;
  if not found or pi.order_id <> new.order_id or pi.status <> 'SUCCEEDED'
     or pi.amount_received_pence is distinct from o.payable_pence then
    raise exception 'tickets require a SUCCEEDED payment for this order whose received amount equals its payable amount'
      using errcode = 'check_violation';
  end if;

  if new.ticket_count <> o.quantity then
    raise exception 'an issuance must cover every ticket on the order (% of %)', new.ticket_count, o.quantity
      using errcode = 'check_violation';
  end if;

  if o.points_applied > 0 then
    if new.points_redeemed <> o.points_applied or new.points_redemption_ref is distinct from o.points_hold_ref then
      raise exception 'a points-discounted order needs its confirmed redemption before issuance'
        using errcode = 'check_violation';
    end if;
    if o.points_hold_status <> 'REDEEMED' then
      raise exception 'a points-discounted order needs its redemption RECORDED (points_hold_status REDEEMED) before issuance'
        using errcode = 'check_violation';
    end if;
  elsif new.points_redeemed <> 0 then
    raise exception 'an order that applied no points cannot record a redemption'
      using errcode = 'check_violation';
  end if;

  select trust_domain into k from ticketing.ticket_signing_keys where key_id = new.key_id;
  if not found or k.trust_domain <> new.trust_domain then
    raise exception 'the signing key does not belong to the issuance trust domain'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

-- ── The worker's privileges ─────────────────────────────────────────────────
-- Outbox: claim (SELECT ... FOR UPDATE needs UPDATE), lease, complete, retry,
-- and enqueue follow-on work (reconciliation, issuance, delivery).
grant select, insert on ticketing.outbox to ticketing_worker;
grant update (status, attempts, next_attempt_at, last_error, completed_at)
  on ticketing.outbox to ticketing_worker;

-- Orders: settle, record redemption, complete/fail/clear points holds and
-- payment attempts, release an order that never became payable, mark issued.
grant update (status, paid_at, payment_attempt_ref, points_hold_ref, points_hold_status,
              released_reason, released_at, fulfilment_status)
  on ticketing.orders to ticketing_worker;

-- Inventory: held -> committed on settlement, held -> released on reconciliation.
grant update (held, committed, updated_at) on ticketing.event_inventory to ticketing_worker;

-- Payment intents: read only (issuance checks the succeeded, amount-matched intent).
grant select on ticketing.payment_intents to ticketing_worker;

-- Tickets: issue (insert only) and deliver.
grant select, insert on ticketing.ticket_signing_keys, ticketing.ticket_issuances,
                        ticketing.tickets, ticketing.ticket_deliveries to ticketing_worker;
grant update (status, adapter, attempts, last_error, captured_ref, updated_at)
  on ticketing.ticket_deliveries to ticketing_worker;

commit;
