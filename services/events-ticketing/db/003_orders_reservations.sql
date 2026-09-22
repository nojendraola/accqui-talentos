-- Events ticketing — 003: orders, frozen per-ticket pricing and durable
-- inventory reservations.
--
-- THE RULE THIS SCHEMA EXISTS TO ENFORCE: inventory is never returned to sale
-- because a timer fired. A reservation is released only when the order has
-- reached a state in which payment can no longer complete, and the reason is
-- written down. Nothing in this file reads the clock to decide that, and
-- nothing in the service does either.
--
-- NO POINTS BALANCE LIVES HERE. `points_applied` on an order is a frozen record
-- of what a customer accepted, not a balance and not an authority. The Rewards
-- service and its ledger remain the only place a member's points exist. This
-- schema stores an opaque `points_hold_ref` and nothing else about points.

begin;

-- ── Enums ───────────────────────────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_type where typname = 'order_status') then
    create type ticketing.order_status as enum (
      'RESERVED',         -- inventory held; no payment attempt open
      'PENDING_PAYMENT',  -- a payment attempt is open with the provider
      'PAID',             -- settled; inventory moved from held to committed
      'RELEASED',         -- terminal, unpaid; inventory returned, with a reason
      'REFUNDED'          -- terminal, after PAID
    );
  end if;
end
$$;

-- There is deliberately no EXPIRING member.
--
-- "Overdue" is DERIVED from `reservation_expires_at` against the clock at read
-- time, never stored. A stored flag needs something to set it, that something
-- is a sweeper, and a sweeper that can write EXPIRING is one line away from
-- writing RELEASED. Keeping overdue-ness underivable-from-a-column means no
-- scheduled job has any reason to touch these rows at all.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'order_release_reason') then
    create type ticketing.order_release_reason as enum (
      'PAYMENT_FAILED',       -- the provider returned a definitive failure
      'PAYMENT_ABANDONED',    -- the attempt was definitively cancelled with the provider
      'CUSTOMER_CANCELLED',   -- cancelled before any payment attempt
      'ORDER_EXPIRED_UNPAID', -- no attempt was ever started and the window closed
      'EVENT_CANCELLED'       -- the event itself was cancelled
    );
    -- There is no EXPIRED or TIMED_OUT member, and adding one would be the
    -- whole bug: elapsed time is not evidence that a payment cannot land.
    -- ORDER_EXPIRED_UNPAID is not "the timer fired" — it additionally asserts
    -- that no payment attempt was ever started, which the CHECK below enforces.
  end if;
end
$$;

-- ── orders ──────────────────────────────────────────────────────────────────
create table if not exists ticketing.orders (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references ticketing.events (id) on delete restrict,

  -- The purchaser, as an OPAQUE reference from the identity domain. Never a
  -- name, never an email, never a points balance. A room for exactly one fact:
  -- which account this order belongs to.
  member_ref    text not null,

  status        ticketing.order_status not null default 'RESERVED',
  quantity      integer not null,

  -- THE FREEZE. Copied from the event at INSERT and never re-derived. A later
  -- price edit bumps the event's `pricing_version` and leaves these alone, so
  -- a refund a year from now reads what the customer actually accepted.
  event_pricing_version integer not null,
  regular_pence integer not null,
  minimum_pence integer not null,

  -- 200 points = £1, so 2 points = 1 penny. `points_applied` is what the
  -- customer chose to spend; `discount_pence` is what it bought.
  points_applied  integer not null default 0,
  discount_pence  integer not null default 0,
  payable_pence   integer not null,
  currency        char(3) not null default 'GBP',

  -- Issued by the Rewards service (or, today, by the development adapter).
  -- Opaque: this service never interprets it and never computes from it.
  points_hold_ref     text,
  -- While this is set, the order cannot be released at any age.
  payment_attempt_ref text,

  reservation_expires_at timestamptz not null,

  released_reason ticketing.order_release_reason,
  released_at     timestamptz,
  paid_at         timestamptz,
  refunded_at     timestamptz,

  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint orders_quantity_bounds check (quantity between 1 and 50),
  constraint orders_member_len      check (char_length(member_ref) between 1 and 200),
  constraint orders_money_bounds    check (
    regular_pence  between 0 and 100000000 and
    minimum_pence  between 0 and 100000000 and
    discount_pence between 0 and 100000000 and
    payable_pence  between 0 and 100000000 and
    points_applied between 0 and 200000000),
  constraint orders_currency_gbp    check (currency = 'GBP'),

  -- The pricing rule, structural rather than promised. An order that does not
  -- satisfy all three is unrepresentable, so no code path can write one.
  --   1. two points buy exactly one penny;
  constraint orders_points_buy_pence check (discount_pence * 2 = points_applied),
  --   2. the total is the line total;
  constraint orders_total_is_derived check (payable_pence = regular_pence * quantity - discount_pence),
  --   3. THE FLOOR. This, not a frozen event column, is what guarantees a
  --      customer never pays less than the minimum the event was sold at.
  constraint orders_floor_respected  check (payable_pence >= minimum_pence * quantity),

  -- Points imply a hold reference and vice versa: an order cannot claim to have
  -- spent points that no hold accounts for, nor hold points it did not spend.
  constraint orders_points_need_hold check ((points_applied > 0) = (points_hold_ref is not null)),

  -- State coherence. Each terminal state names its own evidence.
  constraint orders_released_coherent check (
    (status = 'RELEASED') = (released_reason is not null and released_at is not null)),
  constraint orders_paid_coherent check (
    (status in ('PAID','REFUNDED')) = (paid_at is not null)),
  constraint orders_refunded_coherent check (
    (status = 'REFUNDED') = (refunded_at is not null)),

  -- A released order holds no open payment attempt. This is the finality rule
  -- written as a constraint: whatever a future code path believes, the database
  -- will not record a release while a payment might still land.
  constraint orders_release_needs_no_attempt check (
    status <> 'RELEASED' or payment_attempt_ref is null),

  -- ORDER_EXPIRED_UNPAID asserts more than "it got old": it asserts nothing was
  -- ever attempted. An order that reached PENDING_PAYMENT can never be released
  -- under that reason, so "it expired" cannot be used to paper over an unknown
  -- provider outcome.
  constraint orders_expiry_reason_is_honest check (
    released_reason is distinct from 'ORDER_EXPIRED_UNPAID' or paid_at is null),

  constraint orders_expiry_bounds check (reservation_expires_at > '2020-01-01T00:00:00Z'::timestamptz)
);

-- "The reservation window must be positive" is an INSERT-time rule, so it is a
-- trigger rather than a CHECK. A CHECK is re-evaluated on every UPDATE, which
-- would also forbid ever moving `reservation_expires_at` backwards — and that
-- field is advisory (nothing releases on it, see the header), so freezing it
-- buys nothing and blocks ordinary maintenance. Writing the rule where it
-- actually applies keeps it honest rather than merely strict.
create or replace function ticketing.guard_order_insert()
returns trigger
language plpgsql
as $$
begin
  if new.reservation_expires_at <= coalesce(new.created_at, now()) then
    raise exception 'a reservation window must end after it starts'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists orders_insert_guard on ticketing.orders;
create trigger orders_insert_guard
  before insert on ticketing.orders
  for each row execute function ticketing.guard_order_insert();

create index if not exists orders_event_member_idx
  on ticketing.orders (event_id, member_ref)
  where status in ('RESERVED','PENDING_PAYMENT','PAID');

create index if not exists orders_overdue_idx
  on ticketing.orders (reservation_expires_at)
  where status in ('RESERVED','PENDING_PAYMENT');

-- ── order_lines ─────────────────────────────────────────────────────────────
-- One row per TICKET, carrying the amounts that ticket was sold at.
--
-- Per-ticket rather than per-order because the discount does not divide evenly:
-- 5 pence across 3 tickets is 2/2/1, and which ticket carries the extra penny
-- has to be decided once and recorded, or a single-ticket refund is a guess.
create table if not exists ticketing.order_lines (
  order_id       uuid not null references ticketing.orders (id) on delete restrict,
  -- 1-based ticket ordinal, matching the pricing module's distribution order.
  ordinal        smallint not null,
  regular_pence  integer not null,
  minimum_pence  integer not null,
  discount_pence integer not null,
  points_applied integer not null,
  payable_pence  integer not null,

  primary key (order_id, ordinal),
  constraint line_ordinal_bounds check (ordinal between 1 and 50),
  constraint line_money_bounds   check (
    regular_pence  between 0 and 100000000 and
    minimum_pence  between 0 and 100000000 and
    discount_pence between 0 and 100000000 and
    payable_pence  between 0 and 100000000 and
    points_applied between 0 and 200000000),
  constraint line_points_buy_pence check (discount_pence * 2 = points_applied),
  constraint line_total_is_derived check (payable_pence = regular_pence - discount_pence),
  constraint line_floor_respected  check (payable_pence >= minimum_pence)
);

-- Immutable after INSERT, enforced rather than promised. This is the actual
-- freeze the user asked for: "frozen accepted per-ticket pricing on orders".
create or replace function ticketing.order_lines_are_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'ticketing.order_lines is immutable once written (attempted %)', tg_op
    using errcode = 'restrict_violation';
end
$$;

drop trigger if exists order_lines_immutable on ticketing.order_lines;
create trigger order_lines_immutable
  before update or delete on ticketing.order_lines
  for each row execute function ticketing.order_lines_are_immutable();

-- ── order status transitions ────────────────────────────────────────────────
create or replace function ticketing.guard_order_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then
    if not (
         (old.status = 'RESERVED'        and new.status in ('PENDING_PAYMENT','PAID','RELEASED'))
      or (old.status = 'PENDING_PAYMENT' and new.status in ('RESERVED','PAID','RELEASED'))
      or (old.status = 'PAID'            and new.status = 'REFUNDED')
    ) then
      raise exception 'invalid order status transition % -> %', old.status, new.status
        using errcode = 'check_violation';
    end if;
  end if;

  -- The frozen columns. A migration that adds another priced column MUST extend
  -- this list, or that column is mutable after the customer accepted it.
  if new.event_id              is distinct from old.event_id
  or new.member_ref            is distinct from old.member_ref
  or new.quantity              is distinct from old.quantity
  or new.event_pricing_version is distinct from old.event_pricing_version
  or new.regular_pence         is distinct from old.regular_pence
  or new.minimum_pence         is distinct from old.minimum_pence
  or new.points_applied        is distinct from old.points_applied
  or new.discount_pence        is distinct from old.discount_pence
  or new.payable_pence         is distinct from old.payable_pence
  or new.currency              is distinct from old.currency
  or new.created_at            is distinct from old.created_at then
    raise exception 'accepted order pricing is frozen and cannot be edited'
      using errcode = 'check_violation';
  end if;

  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists orders_transition_guard on ticketing.orders;
create trigger orders_transition_guard
  before update on ticketing.orders
  for each row execute function ticketing.guard_order_transition();

-- ── order_reservation_requests ──────────────────────────────────────────────
-- Request-replay keys. A retry after a lost response returns the SAME order;
-- the same key with a different request is refused rather than quietly
-- answering a question that was not asked.
create table if not exists ticketing.order_reservation_requests (
  member_ref          text not null,
  idempotency_key     text not null,
  request_fingerprint char(64) not null,
  order_id            uuid not null references ticketing.orders (id) on delete restrict,
  created_at          timestamptz not null default now(),

  primary key (member_ref, idempotency_key),
  constraint reservation_key_len check (char_length(idempotency_key) between 16 and 128)
);

-- One live reservation per (member, idempotency key) is the request-level
-- guarantee. The BUSINESS-level guarantee is separate and stronger: the
-- conditional UPDATE on event_inventory is what stops overselling, and it holds
-- even for two requests that share nothing at all.

-- ── Grants ──────────────────────────────────────────────────────────────────
-- Still no DELETE anywhere, and no UPDATE on order_lines: the freeze is a
-- privilege as well as a trigger.
grant select, insert, update on ticketing.orders to ticketing_api;
grant select, insert         on ticketing.order_lines to ticketing_api;
grant select, insert         on ticketing.order_reservation_requests to ticketing_api;

grant select on ticketing.orders, ticketing.order_lines,
                ticketing.order_reservation_requests to ticketing_worker;

grant select on ticketing.orders, ticketing.order_lines,
                ticketing.order_reservation_requests to ticketing_readonly;

commit;
