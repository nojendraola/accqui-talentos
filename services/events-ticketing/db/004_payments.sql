-- Events ticketing — 004: payment intents, webhook events and a durable outbox.
--
-- PROVIDER: Accqui's regular Stripe Payments account. NOT Stripe Connect —
-- Accqui is the merchant of record for ticket sales and there is no
-- connected-account split to a venue or promoter. Test mode only.
--
-- THE AMOUNT IS NEVER TAKEN FROM A BROWSER. `amount_pence` is copied from the
-- order's frozen `payable_pence` at creation, and the webhook compares what the
-- provider says it collected against this row. A mismatch is escalated, never
-- settled.
--
-- WHAT THIS DOES NOT DO: release inventory. Nothing here, and nothing in the
-- service, returns a seat or a points hold because a payment took too long. A
-- failed payment returns the order to RESERVED so the customer can try again;
-- only an explicit, evidenced release gives the seat back.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'payment_status') then
    create type ticketing.payment_status as enum (
      'REQUIRES_PAYMENT',  -- created; the customer has not completed it
      'PROCESSING',        -- the provider is working on it; outcome unknown
      'SUCCEEDED',         -- terminal, and money moved
      'FAILED',            -- terminal for THIS attempt; the order may be retried
      'CANCELLED'          -- terminal for this attempt, by the customer or us
    );
  end if;
  if not exists (select 1 from pg_type where typname = 'outbox_status') then
    create type ticketing.outbox_status as enum ('PENDING','DONE','ABANDONED');
  end if;
end
$$;

-- ── Fulfilment ──────────────────────────────────────────────────────────────
-- PAID is not FULFILLED. Ticket issuance does not exist, so every paid order
-- sits in PENDING and the customer is told so in those words. Nothing sets
-- ISSUED today; the value exists so the column does not have to change shape
-- when issuance is built, and so no screen can be tempted to infer issuance
-- from "paid".
alter table ticketing.orders
  add column if not exists fulfilment_status text not null default 'PENDING'
    check (fulfilment_status in ('PENDING','ISSUED'));

-- ── payment_intents ─────────────────────────────────────────────────────────
create table if not exists ticketing.payment_intents (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references ticketing.orders (id) on delete restrict,
  provider          text not null default 'STRIPE',
  -- The provider's own id. UNIQUE, so a webhook can find exactly one row and a
  -- replayed creation cannot produce two.
  provider_intent_id text not null unique,
  status            ticketing.payment_status not null default 'REQUIRES_PAYMENT',

  -- Copied from the order's FROZEN pricing. Never sent by a browser, never
  -- recomputed later.
  amount_pence      integer not null,
  currency          char(3) not null default 'GBP',

  -- The provider's `created` on the newest event applied to this row. An event
  -- older than this is stale and is ignored: webhooks arrive out of order, and
  -- a late-delivered `processing` must not overwrite a `succeeded`.
  last_event_at     timestamptz,
  amount_received_pence integer,
  failure_code      text,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint payment_amount_bounds check (amount_pence between 1 and 100000000),
  constraint payment_currency_gbp  check (currency = 'GBP'),
  constraint payment_received_bounds check (
    amount_received_pence is null or amount_received_pence between 0 and 100000000),
  -- A succeeded payment must say what it actually collected, so the amount
  -- check below has something to compare against.
  constraint payment_succeeded_has_amount check (
    status <> 'SUCCEEDED' or amount_received_pence is not null)
);

create index if not exists payment_intents_order_idx
  on ticketing.payment_intents (order_id, created_at desc);
-- At most ONE live attempt per order. A second attempt may only be created once
-- the previous one is terminal, which is what stops a customer being charged
-- twice for one order by opening two tabs.
create unique index if not exists payment_intents_one_live_per_order
  on ticketing.payment_intents (order_id)
  where status in ('REQUIRES_PAYMENT','PROCESSING');

-- ── payment_events ──────────────────────────────────────────────────────────
-- Every webhook the provider sends, recorded before it is acted on.
--
-- `provider_event_id` UNIQUE is the whole duplicate-delivery defence: providers
-- retry, and they retry the same event id. The second delivery loses the insert
-- and is acknowledged without being processed again.
create table if not exists ticketing.payment_events (
  id                 bigserial primary key,
  provider           text not null default 'STRIPE',
  provider_event_id  text not null unique,
  event_type         text not null,
  provider_intent_id text,
  -- The provider's own creation time, used for ordering rather than our own
  -- receipt time: delivery order says nothing about event order.
  provider_created_at timestamptz not null,
  received_at        timestamptz not null default now(),
  outcome            text not null,
  detail             text,

  constraint payment_event_outcome check (
    outcome in ('APPLIED','DUPLICATE','STALE','IGNORED','ESCALATED')),
  constraint payment_event_detail_len check (detail is null or char_length(detail) <= 1000)
);

create index if not exists payment_events_intent_idx
  on ticketing.payment_events (provider_intent_id, provider_created_at desc);
-- The queue a person reads when something needed a human.
create index if not exists payment_events_escalated_idx
  on ticketing.payment_events (received_at desc)
  where outcome = 'ESCALATED';

create or replace function ticketing.payment_events_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'ticketing.payment_events is append-only (attempted %)', tg_op
    using errcode = 'restrict_violation';
end
$$;

drop trigger if exists payment_events_immutable on ticketing.payment_events;
create trigger payment_events_immutable
  before update or delete on ticketing.payment_events
  for each row execute function ticketing.payment_events_append_only();

-- ── outbox ──────────────────────────────────────────────────────────────────
-- Work that MUST happen but must not happen inside the webhook request.
--
-- Settling an order calls the Rewards service. If that ran inline, a Rewards
-- outage would fail the webhook, the provider would retry, and in the meantime
-- a payment would have been taken with no record that it settled. Instead the
-- webhook commits the decision and enqueues the work; a worker completes it,
-- retrying until it does. The Rewards operations are idempotent, so
-- at-least-once delivery is safe.
create table if not exists ticketing.payment_outbox (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null,
  order_id       uuid not null references ticketing.orders (id) on delete restrict,
  -- Deduplicates enqueueing, so a replayed webhook cannot queue the same work
  -- twice even if it somehow got past the event table.
  dedupe_key     text not null unique,
  payload        jsonb not null default '{}'::jsonb,
  status         ticketing.outbox_status not null default 'PENDING',
  attempts       integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error     text,
  created_at     timestamptz not null default now(),
  completed_at   timestamptz,

  constraint outbox_kind check (kind in ('SETTLE_ORDER','RELEASE_POINTS_HOLD')),
  constraint outbox_attempts_bounds check (attempts between 0 and 1000),
  constraint outbox_error_len check (last_error is null or char_length(last_error) <= 1000),
  constraint outbox_payload_obj check (jsonb_typeof(payload) = 'object'),
  constraint outbox_done_has_time check ((status = 'DONE') = (completed_at is not null))
);

-- The claim index. Terminal rows leave it, so the queue stays small.
create index if not exists payment_outbox_due_idx
  on ticketing.payment_outbox (next_attempt_at)
  where status = 'PENDING';

-- ABANDONED is not "give up and release". It means a person must look: the
-- money moved and the order did not finish, which is the one situation where
-- doing nothing further automatically is the correct behaviour.

-- ── Grants ──────────────────────────────────────────────────────────────────
grant select, insert, update on ticketing.payment_intents to ticketing_api;
grant select, insert         on ticketing.payment_events  to ticketing_api;
grant usage, select on sequence ticketing.payment_events_id_seq to ticketing_api;
grant select, insert, update on ticketing.payment_outbox   to ticketing_api;

grant select on ticketing.payment_intents, ticketing.payment_events,
                ticketing.payment_outbox to ticketing_worker, ticketing_readonly;

commit;
