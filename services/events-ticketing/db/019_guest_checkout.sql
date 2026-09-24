-- Events ticketing — 019: guest checkout contact details.
-- Additive and default-off at runtime. A guest remains an order-scoped actor;
-- this does not create a member, Rewards account or reusable identity profile.

begin;

alter table ticketing.order_delivery_contacts
  add column if not exists full_name text,
  add column if not exists mobile text,
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists terms_version text;

alter table ticketing.order_delivery_contacts drop constraint if exists delivery_contact_name_len;
alter table ticketing.order_delivery_contacts add constraint delivery_contact_name_len
  check (full_name is null or char_length(full_name) between 2 and 120);

alter table ticketing.order_delivery_contacts drop constraint if exists delivery_contact_mobile_len;
alter table ticketing.order_delivery_contacts add constraint delivery_contact_mobile_len
  check (mobile is null or char_length(mobile) between 8 and 25);

alter table ticketing.order_delivery_contacts drop constraint if exists delivery_contact_source;
alter table ticketing.order_delivery_contacts add constraint delivery_contact_source
  check (source in ('website-account-verified', 'website-guest-supplied'));

-- A guest-supplied address is accepted only alongside the other mandatory
-- checkout details; account-verified orders retain their existing null fields.
alter table ticketing.order_delivery_contacts drop constraint if exists delivery_guest_details_complete;
alter table ticketing.order_delivery_contacts add constraint delivery_guest_details_complete check (
  source <> 'website-guest-supplied' or (
    full_name is not null and mobile is not null
    and terms_accepted_at is not null and terms_version = 'events-v1'
  )
);

grant insert (order_id, email, source, full_name, mobile, terms_accepted_at, terms_version)
  on ticketing.order_delivery_contacts to ticketing_api;

-- Migration 014 granted the worker table-wide SELECT before name/mobile
-- existed. Replace it with the two columns delivery actually reads so adding
-- guest PII does not silently widen the worker's authority.
revoke select on ticketing.order_delivery_contacts from ticketing_worker;
grant select (order_id, email) on ticketing.order_delivery_contacts to ticketing_worker;

-- Email carries only a random, 30-minute, single-use exchange code. The raw
-- code is never stored; consuming it once produces the longer-lived,
-- order-scoped cookie capability through the API.
create table if not exists ticketing.guest_ticket_exchanges (
  order_id uuid primary key references ticketing.orders(id) on delete cascade,
  guest_ref text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint guest_exchange_ref check (guest_ref ~ '^guest:[0-9a-fA-F-]{36}$'),
  constraint guest_exchange_hash check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint guest_exchange_expiry check (expires_at > created_at),
  constraint guest_exchange_consumed check (consumed_at is null or consumed_at >= created_at)
);

revoke all on ticketing.guest_ticket_exchanges from public;
grant insert, update (guest_ref, token_hash, expires_at, consumed_at)
  on ticketing.guest_ticket_exchanges to ticketing_worker;
grant select (order_id, guest_ref, token_hash, expires_at, consumed_at), update (consumed_at)
  on ticketing.guest_ticket_exchanges to ticketing_api;

comment on column ticketing.order_delivery_contacts.full_name is
  'Guest checkout name for ticket fulfilment and event support. Order-scoped; never a member profile.';
comment on column ticketing.order_delivery_contacts.mobile is
  'Mandatory guest checkout mobile for urgent event fulfilment contact. Order-scoped; never a member profile.';
comment on column ticketing.order_delivery_contacts.terms_accepted_at is
  'Server timestamp recording acceptance of the versioned Events checkout terms.';

commit;
