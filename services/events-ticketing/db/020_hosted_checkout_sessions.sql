-- Events ticketing — 020: order-bound Stripe Checkout Sessions.
--
-- A hosted Checkout Session is a payment attempt even before Stripe creates
-- its PaymentIntent. Recording it separately keeps that interval explicit:
-- inventory cannot be released while the hosted session can still take money,
-- and the eventual PaymentIntent is linked only from a verified webhook.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'checkout_session_status') then
    create type ticketing.checkout_session_status as enum ('OPEN', 'COMPLETE', 'EXPIRED');
  end if;
end
$$;

create table if not exists ticketing.checkout_sessions (
  id                    uuid primary key default gen_random_uuid(),
  order_id              uuid not null references ticketing.orders (id) on delete restrict,
  provider               text not null default 'STRIPE',
  provider_session_id    text not null unique,
  provider_intent_id     text unique,
  status                 ticketing.checkout_session_status not null default 'OPEN',
  amount_pence           integer not null,
  currency               char(3) not null default 'GBP',
  expires_at             timestamptz not null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint checkout_session_amount_bounds check (amount_pence between 1 and 100000000),
  constraint checkout_session_currency_gbp check (currency = 'GBP'),
  constraint checkout_session_expiry_bounds check (expires_at > created_at),
  constraint checkout_session_complete_has_intent check (
    status <> 'COMPLETE' or provider_intent_id is not null)
);

create index if not exists checkout_sessions_order_idx
  on ticketing.checkout_sessions (order_id, created_at desc);

create unique index if not exists checkout_sessions_one_open_per_order
  on ticketing.checkout_sessions (order_id)
  where status = 'OPEN';

-- Migration 012 protects RELEASED orders from live PaymentIntents. Hosted
-- Checkout adds a provider object which is payable before a PaymentIntent
-- exists, so extend that same database invariant. This is the final backstop
-- if an application path ever forgets the hosted-session check.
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
    if exists (select 1 from ticketing.checkout_sessions
                where order_id = new.id and status = 'OPEN') then
      raise exception 'an order with an open hosted checkout cannot be released'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end
$$;

grant select, insert, update on ticketing.checkout_sessions to ticketing_api;
grant select on ticketing.checkout_sessions to ticketing_worker, ticketing_readonly;

comment on table ticketing.checkout_sessions is
  'Order-bound Stripe hosted Checkout Sessions. URLs are never stored; the session id is the open payment-attempt reference until a verified webhook links its PaymentIntent.';

commit;
