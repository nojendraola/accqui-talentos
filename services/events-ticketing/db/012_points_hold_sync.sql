-- Events ticketing — 012: payment attempts, release and the Rewards hold, with
-- no Rewards request inside a transaction.
--
-- See docs/architecture/events-points-hold-sync.md. In short: attach, clear and
-- release used to call Rewards while holding the order row lock (and, for
-- release, the event's inventory row lock) inside one transaction, so a slow
-- Rewards stalled buyers and a commit failure after a successful Rewards call
-- left the two systems disagreeing with nothing queued to notice.
--
-- Now a short transaction records the DESIRED state and bumps a generation, the
-- Rewards call happens with no lock held, and a compare-and-set transaction
-- records that generation as synced. A release returns the seat only after
-- Rewards confirms the points are released.
--
-- Numbered 012 because PR #50 (scanner) uses 010 and 011 on its branch. The
-- migrator applies files by name, so the gap is harmless on either branch.
--
-- Additive. No existing row is rewritten.

begin;

-- ── Desired-state generations ───────────────────────────────────────────────
alter table ticketing.orders
  add column if not exists points_sync_generation   integer not null default 0,
  add column if not exists points_synced_generation integer not null default 0,
  -- A release that is waiting for Rewards to confirm the points are back.
  add column if not exists release_requested_reason ticketing.order_release_reason,
  add column if not exists release_requested_at     timestamptz;

alter table ticketing.orders drop constraint if exists orders_points_sync_generation_bounds;
alter table ticketing.orders
  add constraint orders_points_sync_generation_bounds check (
    points_synced_generation >= 0 and points_synced_generation <= points_sync_generation);

alter table ticketing.orders drop constraint if exists orders_release_request_coherent;
alter table ticketing.orders
  add constraint orders_release_request_coherent check (
    (release_requested_reason is null) = (release_requested_at is null)
    -- Only an unpaid, still-reserved order with no open attempt can be waiting
    -- to be released. Anything else is either already final or still payable.
    and (release_requested_at is null or (status = 'RESERVED' and payment_attempt_ref is null)));

-- ── points_hold_status gains RELEASED ───────────────────────────────────────
-- Recorded only once Rewards has confirmed the release. Existing released
-- orders that still say HELD (released before this migration) are left as they
-- are: they are history, and this migration rewrites nothing.
alter table ticketing.orders drop constraint if exists orders_points_hold_status_check;
alter table ticketing.orders
  add constraint orders_points_hold_status_check
    check (points_hold_status in ('NOT_REQUIRED','PENDING','HELD','FAILED','REDEEMED','RELEASED'));

alter table ticketing.orders drop constraint if exists orders_points_hold_coherent;
alter table ticketing.orders
  add constraint orders_points_hold_coherent check (
    (points_applied = 0 and points_hold_status = 'NOT_REQUIRED' and points_hold_ref is null)
    or (points_applied > 0 and points_hold_status in ('PENDING','FAILED') and points_hold_ref is null)
    or (points_applied > 0 and points_hold_status in ('HELD','REDEEMED') and points_hold_ref is not null)
    or (points_applied > 0 and points_hold_status = 'RELEASED' and points_hold_ref is not null
        and status = 'RELEASED')
  );

-- REDEEMED and RELEASED are both one-way.
create or replace function ticketing.guard_points_hold_redeemed()
returns trigger
language plpgsql
as $$
begin
  if old.points_hold_status = 'REDEEMED' and new.points_hold_status <> 'REDEEMED' then
    raise exception 'a redeemed points hold cannot change status'
      using errcode = 'check_violation';
  end if;
  if old.points_hold_status = 'RELEASED' and new.points_hold_status <> 'RELEASED' then
    raise exception 'a released points hold cannot change status'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

-- ── Never RELEASED while a payment can still complete, or already did ───────
-- `orders_release_needs_no_attempt` checks the order's own attempt column. This
-- also checks the payment intents themselves, because an intent can exist
-- without the attempt being recorded (a crash between the two, before 012) and
-- a declined intent stays payable.
create or replace function ticketing.guard_release_needs_no_live_payment()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'RELEASED' and old.status is distinct from 'RELEASED' then
    if exists (select 1 from ticketing.payment_intents
                where order_id = new.id
                  and status in ('REQUIRES_PAYMENT','PROCESSING','SUCCEEDED')) then
      raise exception 'an order with a live or succeeded payment cannot be released'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists orders_release_needs_no_live_payment on ticketing.orders;
create trigger orders_release_needs_no_live_payment
  before update of status on ticketing.orders
  for each row execute function ticketing.guard_release_needs_no_live_payment();

-- ── Outbox: a fence, not just a lease ───────────────────────────────────────
-- A lease hides a claimed item; it does not stop the worker that claimed it.
-- Each claim gets a fresh token, and completion or failure only lands if the
-- token still matches, so a worker that outlived its lease cannot overwrite
-- the outcome recorded by the worker that took the item over.
alter table ticketing.outbox add column if not exists lease_token uuid;

alter table ticketing.outbox drop constraint if exists outbox_kind;
alter table ticketing.outbox
  add constraint outbox_kind check (kind in (
    'SETTLE_ORDER',
    'RELEASE_POINTS_HOLD',
    'COMPLETE_POINTS_HOLD',
    'RECONCILE_POINTS_HOLD',
    'ISSUE_TICKETS',
    'DELIVER_TICKETS',
    -- Bring the Rewards hold to the order's desired state (attempt attached,
    -- attempt cleared, or released), verifying first. Abandoning it releases
    -- nothing.
    'SYNC_POINTS_HOLD'
  ));

-- ── Grants ──────────────────────────────────────────────────────────────────
-- The API role already has table-level UPDATE on orders and outbox. The worker's
-- are column-scoped (008); extend them to exactly the new columns it writes.
grant update (points_sync_generation, points_synced_generation,
              release_requested_reason, release_requested_at)
  on ticketing.orders to ticketing_worker;
grant update (lease_token) on ticketing.outbox to ticketing_worker;

commit;
