-- Events ticketing — 005: durable inventory first, points second.
--
-- WHY THIS EXISTS. 003 and 004 reserved points BEFORE committing the inventory
-- transaction. The stated reason was sound — never make a network call while
-- holding the inventory row lock — but the ordering chosen to achieve it was
-- wrong, and it traded a liveness problem for a DURABILITY one:
--
--   the points hold was taken against an order id that had not yet been
--   written anywhere. A crash between the hold and the commit left a hold in
--   the Rewards ledger keyed to an order that exists in no database of ours.
--   Nothing on our side could find it, because nothing on our side knew the
--   order had ever been attempted.
--
-- The agreed workflow avoids BOTH problems: durably reserve inventory and
-- commit, then hold points outside any transaction. Every intermediate state is
-- then recorded in our own database, so every failure is recoverable from it.
--
-- The cost is a window in which an order holds inventory and claims a discount
-- whose points are not yet held. That window is made safe by making it
-- REPRESENTABLE and UNPAYABLE: `points_hold_status`, and a CHECK that an order
-- cannot become payable until the points are actually held.

begin;

-- ── points_hold_status ──────────────────────────────────────────────────────
-- NOT_REQUIRED — no points on this order; nothing to hold.
-- PENDING      — inventory is held and the order is durable, but the Rewards
--                hold has not been confirmed. NOT PAYABLE.
-- HELD         — confirmed. `points_hold_ref` names it.
-- FAILED       — the hold can never be taken, and the order was released. The
--                frozen pricing STAYS as written: `points_applied` records what
--                the customer accepted, and erasing it to satisfy a constraint
--                would destroy the record of what was attempted.
alter table ticketing.orders
  add column if not exists points_hold_status text not null default 'NOT_REQUIRED'
    check (points_hold_status in ('NOT_REQUIRED','PENDING','HELD','FAILED'));

-- Existing rows predate the column: any with points already carry a real hold.
update ticketing.orders
   set points_hold_status = 'HELD'
 where points_applied > 0 and points_hold_ref is not null
   and points_hold_status = 'NOT_REQUIRED';

-- 003 required a hold reference whenever points were applied. That is exactly
-- the PENDING window, so the rule moves onto the status.
alter table ticketing.orders drop constraint if exists orders_points_need_hold;

alter table ticketing.orders
  add constraint orders_points_hold_coherent check (
    (points_applied = 0 and points_hold_status = 'NOT_REQUIRED' and points_hold_ref is null)
    or (points_applied > 0 and points_hold_status in ('PENDING','FAILED') and points_hold_ref is null)
    or (points_applied > 0 and points_hold_status = 'HELD' and points_hold_ref is not null)
  );

-- THE SAFETY PROPERTY THIS WHOLE MIGRATION EXISTS FOR.
--
-- An order may not become payable, or paid, until its points are actually held.
-- Without this, the PENDING window would let a customer pay a discounted price
-- for a discount nobody was holding — and once money has moved, the cheap fix
-- (release and start again) is gone.
--
-- It is also what makes automatic release SAFE in the PENDING window: a payment
-- attempt cannot exist for an order that never became payable, so returning the
-- seat cannot strand money.
alter table ticketing.orders
  add constraint orders_payable_needs_points_held check (
    status not in ('PENDING_PAYMENT','PAID','REFUNDED')
    or points_hold_status in ('NOT_REQUIRED','HELD')
  );

-- A release reason for the one case the system may resolve by itself.
alter table ticketing.orders drop constraint if exists orders_released_reason_known;
alter table ticketing.orders
  add constraint orders_released_reason_known check (
    released_reason is null or released_reason::text in (
      'PAYMENT_FAILED','PAYMENT_ABANDONED','CUSTOMER_CANCELLED',
      'ORDER_EXPIRED_UNPAID','EVENT_CANCELLED','POINTS_HOLD_FAILED')
  );

do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
     where t.typname = 'order_release_reason' and e.enumlabel = 'POINTS_HOLD_FAILED'
  ) then
    alter type ticketing.order_release_reason add value 'POINTS_HOLD_FAILED';
  end if;
end
$$;

-- ── The outbox is no longer only about payments ─────────────────────────────
-- It now also carries the recovery step between "inventory committed" and
-- "points held". A table called `payment_outbox` holding order-recovery work is
-- the kind of drift that makes a schema lie, so it is renamed rather than
-- quietly widened.
alter table if exists ticketing.payment_outbox rename to outbox;
alter index if exists payment_outbox_due_idx rename to outbox_due_idx;

alter table ticketing.outbox drop constraint if exists outbox_kind;
alter table ticketing.outbox
  add constraint outbox_kind check (kind in (
    'SETTLE_ORDER',
    'RELEASE_POINTS_HOLD',
    -- Completes the Rewards hold for an order whose inventory is already
    -- durably reserved. Abandoning THIS releases the order, because no payment
    -- attempt can exist for it. Abandoning SETTLE_ORDER never releases
    -- anything, because money has already moved.
    'COMPLETE_POINTS_HOLD'
  ));

commit;
