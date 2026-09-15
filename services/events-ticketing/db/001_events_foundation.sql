-- Events ticketing — 001: events, Accqui allocation inventory, audit history.
--
-- TARGET: Cloud SQL PostgreSQL. RUN TODAY: a disposable local PostgreSQL 16
-- cluster. Nothing is provisioned in GCP and nothing is applied to any hosted
-- database by this file existing. It is applied by the one-shot migrator, as
-- `ticketing_owner`, never by the serving container.
--
-- COMPATIBILITY, deliberately kept narrow so local IS Cloud SQL:
--   * core PostgreSQL 16 only, plus pgcrypto, which Cloud SQL offers;
--   * no superuser-only feature, no local-only extension, no `search_path`
--     trickery, and no dependency on the database being called anything;
--   * every privilege is granted explicitly, so a test running as
--     `ticketing_api` proves what the application role can actually do.
--
-- NOT IN SUPABASE. Events tables live here and only here, and there is no
-- points balance anywhere in this schema — see the note on audit_events.

begin;

create extension if not exists pgcrypto;

create schema if not exists ticketing;

-- ── Roles ───────────────────────────────────────────────────────────────────
-- Four roles because "the app can do anything" is not a boundary. Created
-- without LOGIN; a deployment attaches credentials (Cloud SQL IAM) separately,
-- so this file never contains or implies a password.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ticketing_api') then
    create role ticketing_api nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'ticketing_worker') then
    create role ticketing_worker nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'ticketing_readonly') then
    create role ticketing_readonly nologin;
  end if;
end
$$;

grant usage on schema ticketing to ticketing_api, ticketing_worker, ticketing_readonly;

-- ── Enums ───────────────────────────────────────────────────────────────────
-- Named types rather than text + CHECK, so an unknown status cannot be written
-- by any path, including a hand-run UPDATE during an incident.
do $$
begin
  if not exists (select 1 from pg_type where typname = 'event_status') then
    create type ticketing.event_status as enum ('DRAFT','PUBLISHED','SALES_CLOSED','CANCELLED');
  end if;
end
$$;

-- ── events ──────────────────────────────────────────────────────────────────
create table if not exists ticketing.events (
  id                uuid primary key default gen_random_uuid(),
  status            ticketing.event_status not null default 'DRAFT',

  title             text not null,
  description       text not null default '',
  -- A Cloud Storage object NAME, never bytes and never a signed URL. A signed
  -- URL expires; a row that stored one would rot. The read path mints a URL.
  artwork_object    text,

  venue_name        text not null,
  venue_address     text not null,
  venue_city        text not null,

  -- Instants, plus the venue's IANA zone kept alongside. A door time is a fact
  -- about the venue, so the zone is data, not a rendering preference, and it is
  -- needed to state "event end" for the offline pack policy later.
  starts_at         timestamptz not null,
  ends_at           timestamptz not null,
  timezone          text not null default 'Europe/London',

  entry_conditions  text[] not null default '{}',

  regular_pence     integer not null,
  minimum_pence     integer not null,

  sales_open_at     timestamptz,
  sales_close_at    timestamptz,
  max_per_account   integer not null,

  -- Bumped on every audited change, so a quote can be frozen against the exact
  -- version it was computed from and a stale accept can be refused.
  version           integer not null default 1,

  created_at        timestamptz not null default now(),
  created_by        text not null,
  updated_at        timestamptz not null default now(),
  updated_by        text not null,

  constraint events_title_len       check (char_length(title) between 1 and 200),
  constraint events_desc_len        check (char_length(description) <= 4000),
  constraint events_venue_len       check (char_length(venue_name) between 1 and 200
                                       and char_length(venue_address) between 1 and 300
                                       and char_length(venue_city) between 1 and 120),
  constraint events_artwork_len     check (artwork_object is null or char_length(artwork_object) between 1 and 512),
  constraint events_conditions_len  check (cardinality(entry_conditions) <= 20),
  -- Money. The floor rule the whole product rests on, enforced by the database
  -- and not only by the pricing module: a floor above the price would turn the
  -- discount cap negative, and a negative price is not a price.
  constraint events_price_bounds    check (regular_pence between 0 and 100000000),
  constraint events_floor_bounds    check (minimum_pence between 0 and 100000000),
  constraint events_floor_le_price  check (minimum_pence <= regular_pence),
  constraint events_limit_bounds    check (max_per_account between 1 and 50),
  constraint events_time_order      check (ends_at > starts_at),
  constraint events_sales_order     check (sales_open_at is null or sales_close_at is null
                                           or sales_close_at > sales_open_at),
  constraint events_tz_len          check (char_length(timezone) between 1 and 64)
);

create index if not exists events_discovery_idx
  on ticketing.events (starts_at)
  where status = 'PUBLISHED';

-- Customer discovery reads THIS, not the table. A view cannot forget its own
-- WHERE clause, so a future query that omits the status filter still cannot
-- expose a draft or cancelled event to a customer.
create or replace view ticketing.published_events as
  select id, title, description, artwork_object,
         venue_name, venue_address, venue_city,
         starts_at, ends_at, timezone, entry_conditions,
         regular_pence, minimum_pence, sales_open_at, sales_close_at,
         max_per_account, version
    from ticketing.events
   where status = 'PUBLISHED';

-- ── event_inventory ─────────────────────────────────────────────────────────
-- Accqui's own purchased allocation — NOT the venue's capacity. Separate from
-- `events` so a reservation locks the counter row while an administrator may be
-- editing the event record at the same moment.
create table if not exists ticketing.event_inventory (
  event_id    uuid primary key references ticketing.events (id) on delete restrict,
  allocation  integer not null,
  held        integer not null default 0,
  committed   integer not null default 0,
  updated_at  timestamptz not null default now(),

  constraint inventory_allocation_bounds check (allocation between 0 and 1000000),
  constraint inventory_non_negative      check (held >= 0 and committed >= 0),
  -- The backstop. Every reserving path uses a conditional UPDATE, but this is
  -- what holds if a future code path forgets: the database will not record more
  -- commitments than Accqui has tickets for.
  constraint inventory_within_allocation check (held + committed <= allocation)
);

-- ── audit_events ────────────────────────────────────────────────────────────
-- Append-only history of privileged operations. Deliberately holds NO points
-- balance, NO card data, NO token and NO coordinate: an audit row is read by
-- support during an incident and must be safe to read.
create table if not exists ticketing.audit_events (
  id            bigserial primary key,
  occurred_at   timestamptz not null default now(),
  actor_kind    text not null,
  actor_ref     text not null,
  action        text not null,
  resource_kind text not null,
  resource_ref  text,
  outcome       text not null,
  reason        text,
  request_id    text,
  -- Bounded, scalar-only payload. jsonb so it can be queried; the application
  -- refuses nested objects, so nothing large or PII-shaped slips in.
  safe_payload  jsonb not null default '{}'::jsonb,

  constraint audit_actor_kind  check (actor_kind in ('STAFF','SYSTEM')),
  constraint audit_outcome     check (outcome in ('AUTHORISED','DENIED','FAILED')),
  constraint audit_action_len  check (char_length(action) between 1 and 100),
  constraint audit_reason_len  check (reason is null or char_length(reason) <= 1000),
  constraint audit_payload_obj check (jsonb_typeof(safe_payload) = 'object')
);

create index if not exists audit_resource_idx on ticketing.audit_events (resource_ref, occurred_at desc);

-- Append-only, enforced rather than promised: no UPDATE or DELETE grant is
-- issued below, and this trigger refuses both even for a role that acquires one.
create or replace function ticketing.audit_is_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'ticketing.audit_events is append-only (attempted %)', tg_op
    using errcode = 'restrict_violation';
end
$$;

drop trigger if exists audit_append_only on ticketing.audit_events;
create trigger audit_append_only
  before update or delete on ticketing.audit_events
  for each row execute function ticketing.audit_is_append_only();

-- ── Event status transitions ────────────────────────────────────────────────
-- DRAFT → PUBLISHED → SALES_CLOSED, and any of those → CANCELLED.
-- CANCELLED is terminal. Enforced in the database so a transition cannot be
-- skipped by a new code path, a script, or a console session during an incident.
create or replace function ticketing.guard_event_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then
    if not (
         (old.status = 'DRAFT'        and new.status in ('PUBLISHED','CANCELLED'))
      or (old.status = 'PUBLISHED'    and new.status in ('SALES_CLOSED','CANCELLED'))
      or (old.status = 'SALES_CLOSED' and new.status = 'CANCELLED')
    ) then
      raise exception 'invalid event status transition % -> %', old.status, new.status
        using errcode = 'check_violation';
    end if;
  end if;

  -- The price floor is frozen once an event is on sale. Moving it afterwards
  -- would change what an already-accepted quote meant, and quotes freeze the
  -- floor per ticket for refunds.
  if old.status <> 'DRAFT' and new.minimum_pence is distinct from old.minimum_pence then
    raise exception 'minimum_pence cannot change after an event leaves DRAFT'
      using errcode = 'check_violation';
  end if;

  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists events_transition_guard on ticketing.events;
create trigger events_transition_guard
  before update on ticketing.events
  for each row execute function ticketing.guard_event_transition();

-- ── Allocation guard ────────────────────────────────────────────────────────
-- Raising allocation is free. LOWERING it below what is already committed is
-- refused: those are tickets people either hold or have bought, and the
-- database is the last place that can still say no.
--
-- The CHECK constraint above would also catch this, but only with a constraint
-- violation that reads as a bug. This raises the real reason, which is what an
-- administrator needs to see.
create or replace function ticketing.guard_allocation_change()
returns trigger
language plpgsql
as $$
begin
  if new.allocation < old.held + old.committed then
    raise exception
      'allocation % is below outstanding commitments (held %, committed %)',
      new.allocation, old.held, old.committed
      using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists inventory_allocation_guard on ticketing.event_inventory;
create trigger inventory_allocation_guard
  before update on ticketing.event_inventory
  for each row execute function ticketing.guard_allocation_change();

-- ── Grants ──────────────────────────────────────────────────────────────────
-- Explicit, per table, per verb. Note what is NOT here:
--   * no DELETE anywhere — history is not removable;
--   * no UPDATE on audit_events — it is append-only in privilege as well as in
--     trigger;
--   * no DDL for any runtime role.
grant select, insert, update on ticketing.events          to ticketing_api;
grant select, insert, update on ticketing.event_inventory to ticketing_api;
grant select, insert          on ticketing.audit_events    to ticketing_api;
grant usage, select on sequence ticketing.audit_events_id_seq to ticketing_api;
grant select on ticketing.published_events to ticketing_api;

grant select on ticketing.events, ticketing.event_inventory to ticketing_worker;
grant select, insert on ticketing.audit_events to ticketing_worker;
grant usage, select on sequence ticketing.audit_events_id_seq to ticketing_worker;

grant select on ticketing.events, ticketing.event_inventory,
                ticketing.audit_events, ticketing.published_events
  to ticketing_readonly;

commit;
