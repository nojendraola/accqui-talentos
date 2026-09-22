-- Events ticketing — 014: where to send a customer's tickets.
--
-- ── AN APPROVED, NARROW EXCEPTION TO THE NO-EMAIL RULE ──────────────────────
-- `ticketing.orders.member_ref` carries the comment "Never a name, never an
-- email, never a points balance" (003), and that rule stands for orders.
--
-- It could not stand for DELIVERY. A ticket email is sent by a background
-- worker, minutes or hours after checkout, with no customer session — that is
-- deliberate, so settlement and delivery survive a session expiring. And there
-- was no way for that worker to learn an address: the member reference is
-- opaque, `accqui.members` has no email column, and `external_auth_subject` is
-- a KEYED ONE-WAY FINGERPRINT, so a member id cannot be turned back into an
-- account. Every route to an address was closed.
--
-- The product owner approved this specific change on 18 September 2026: store
-- the verified checkout recipient in the Events database, in a dedicated
-- record, and leave Rewards alone. Recorded in `docs/DECISIONS.md`.
--
-- What that approval is NOT: a member registry, a reversible identity mapping,
-- or a second account-link database. This table holds one address per order,
-- for one purpose.
--
-- Additive. No existing table or row is altered except the delivery status
-- vocabulary, which is widened below.

begin;

-- ── Delivery contacts ───────────────────────────────────────────────────────
create table if not exists ticketing.order_delivery_contacts (
  -- One order, one recipient, for ever. The PRIMARY KEY is the order, so a
  -- second contact for the same order is unrepresentable rather than refused
  -- by a code path somebody could forget.
  order_id    uuid primary key references ticketing.orders (id) on delete cascade,

  -- The account address as the WEBSITE verified it server-side during checkout,
  -- from the signed-in session. Never a value typed into a browser field: there
  -- is no such field, and the API refuses a reserve that tries to supply one on
  -- an unauthenticated path.
  email       text not null,

  -- Where the address came from, so provenance is a fact in the row rather than
  -- an assumption about the caller. Only one value exists; a second would be a
  -- deliberate, reviewable change.
  source      text not null default 'website-account-verified',

  captured_at timestamptz not null default now(),

  constraint delivery_contact_email_len check (char_length(email) between 3 and 320),
  -- Deliberately loose: a syntax test is not a validity test, and the address
  -- was already verified by the identity provider. This only stops something
  -- that is obviously not an address at all reaching a send.
  constraint delivery_contact_email_shape check (email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  constraint delivery_contact_source check (source in ('website-account-verified'))
);

-- ── The recipient never changes silently ────────────────────────────────────
--
-- If somebody changes their account email next month, the tickets they already
-- bought must not quietly start going somewhere else — and an email already
-- sent must stay explainable by the row. So the contact is write-once: the
-- trigger refuses every UPDATE. A correction is a deliberate act with database
-- access, not a side effect of an account edit.
create or replace function ticketing.delivery_contacts_are_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'ticketing.order_delivery_contacts is immutable once written (attempted %)', tg_op
    using errcode = 'restrict_violation';
end;
$$;

drop trigger if exists delivery_contacts_immutable on ticketing.order_delivery_contacts;
create trigger delivery_contacts_immutable
  before update on ticketing.order_delivery_contacts
  for each row execute function ticketing.delivery_contacts_are_immutable();

-- ── Truthful delivery states ────────────────────────────────────────────────
--
-- 007 allowed PENDING | CAPTURED | FAILED and said "SENT is deliberately
-- absent: no real provider exists to have sent anything." One does now, so the
-- vocabulary grows — and it distinguishes three genuinely different claims:
--
--   CAPTURED   a development capture wrote a file. NOTHING was sent.
--   ACCEPTED   a provider accepted the message and returned an id. That is
--              acceptance, not arrival.
--   DELIVERED  the provider afterwards confirmed delivery to the mailbox.
--
-- SENT is still absent, because it would mean whichever of those the reader
-- assumed.
alter table ticketing.ticket_deliveries drop constraint if exists delivery_status;
alter table ticketing.ticket_deliveries add constraint delivery_status
  check (status in ('PENDING','CAPTURED','ACCEPTED','DELIVERED','SUPPRESSED','FAILED'));

-- The provider's own identifier for the message, so acceptance can be matched
-- to a later delivery confirmation and quoted in a support conversation.
alter table ticketing.ticket_deliveries
  add column if not exists provider_message_id text,
  add column if not exists accepted_at         timestamptz,
  add column if not exists delivered_at        timestamptz;

alter table ticketing.ticket_deliveries drop constraint if exists delivery_provider_id_len;
alter table ticketing.ticket_deliveries add constraint delivery_provider_id_len
  check (provider_message_id is null or char_length(provider_message_id) between 1 and 200);

-- 007 required a captured_ref for CAPTURED. Keep that, and require a provider
-- id for the states that claim a provider was involved.
alter table ticketing.ticket_deliveries drop constraint if exists delivery_captured_has_ref;
alter table ticketing.ticket_deliveries add constraint delivery_captured_has_ref
  check ((status = 'CAPTURED') = (captured_ref is not null));
alter table ticketing.ticket_deliveries drop constraint if exists delivery_accepted_has_provider_id;
alter table ticketing.ticket_deliveries add constraint delivery_accepted_has_provider_id
  check (status not in ('ACCEPTED','DELIVERED') or provider_message_id is not null);

-- ── Grants: as narrow as the purpose ────────────────────────────────────────
--
-- The API INSERTS a contact during checkout and never reads one back. The
-- WORKER reads it to address a delivery and never writes one. Neither can
-- update: the trigger refuses anyway, and the privilege is not granted either,
-- so the rule holds at two levels.
--
-- `ticketing_readonly` is deliberately NOT granted. It exists for support and
-- analytics queries, and an address is not analytics data.
grant insert on ticketing.order_delivery_contacts to ticketing_api;
grant select on ticketing.order_delivery_contacts to ticketing_worker;

-- The worker records acceptance and delivery confirmation on the delivery row.
grant update (provider_message_id, accepted_at, delivered_at)
  on ticketing.ticket_deliveries to ticketing_worker;

-- ── Retention ───────────────────────────────────────────────────────────────
--
-- `on delete cascade` above is the whole retention mechanism, deliberately:
-- the contact cannot outlive its order, so whatever policy eventually governs
-- order retention governs this row too, with nothing separate to remember.
--
-- There is NO automated erasure in this service today — for orders, tickets or
-- anything else — and this migration does not invent one. When an erasure path
-- is built it must cover this table explicitly; it is named in
-- `docs/architecture/events-ticket-email.md` so that is not left to memory.
comment on table ticketing.order_delivery_contacts is
  'Verified checkout recipient for ticket delivery. Approved exception to the '
  'no-email rule (DECISIONS.md, 18 September 2026). One address per order, '
  'write-once, deleted with its order. Never in QR payloads, offline packs, '
  'logs or audit payloads.';

commit;
