-- Events ticketing — 010: offline scanning. Event staff grants, scanner devices,
-- signed ticket packs, admissions, conflicts, and the sales-closure time.
--
-- Operating rules (confirmed): docs/architecture/events-scanner-operating-policies.md
--   * ONE ACTIVE OFFLINE SCANNING DEVICE PER EVENT. Enforced by a partial unique
--     index, not by code alone.
--   * NO REMOTE TAKEOVER. An ACTIVE device can only become SURRENDERED, which the
--     service allows only from the device itself after every admission is
--     synchronised and every conflict resolved. There is no transition from
--     ACTIVE to anything else, so a lost or unreachable phone cannot be replaced
--     by any path, including a hand-run UPDATE during an incident.
--   * SERVER-RECORDED vs SCANNER-ACKNOWLEDGED. A pack is recorded when prepared;
--     it is acknowledged only when the device reports it installed it. Two
--     columns, never one.
--   * A TICKET IS ADMITTED AT MOST ONCE. A second admission record for the same
--     ticket is kept as a CONFLICT for a person to review, never silently merged
--     and never dropped.
--
-- Timing values (sales cutoff, checkout window, pack freshness and expiry) are
-- NOT in this schema: they are not approved. The service reads explicit
-- DEVELOPMENT-only configuration and refuses to prepare packs without it.
--
-- DEVELOPMENT trust domain only, like migration 007: production keys and
-- production packs cannot be written here.

begin;

-- ── When sales closed ───────────────────────────────────────────────────────
-- Stamped by the database at the SALES_CLOSED transition, so the checkout
-- window is measured from a time no caller supplied.
alter table ticketing.events add column if not exists sales_closed_at timestamptz;

create or replace function ticketing.stamp_sales_closed() returns trigger
language plpgsql as $$
begin
  if new.status = 'SALES_CLOSED' and old.status is distinct from 'SALES_CLOSED' then
    new.sales_closed_at := now();
  elsif new.sales_closed_at is distinct from old.sales_closed_at then
    raise exception 'sales_closed_at is set only by the SALES_CLOSED transition'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists events_stamp_sales_closed on ticketing.events;
create trigger events_stamp_sales_closed before update on ticketing.events
  for each row execute function ticketing.stamp_sales_closed();

-- Audit rows may now come from event staff and scanner devices as well.
alter table ticketing.audit_events drop constraint if exists audit_actor_kind;
alter table ticketing.audit_events add constraint audit_actor_kind
  check (actor_kind in ('STAFF','SYSTEM','EVENT_STAFF','SCANNER_DEVICE'));

-- ── Event staff grants ──────────────────────────────────────────────────────
-- Per-event authority. Granted by Accqui staff; checked on every event-staff
-- request. Revocation is a timestamp, never a delete.
create table if not exists ticketing.event_staff_grants (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references ticketing.events (id) on delete restrict,
  staff_ref   text not null,
  role        text not null,
  granted_by  text not null,
  granted_at  timestamptz not null default now(),
  revoked_by  text,
  revoked_at  timestamptz,

  constraint staff_grant_role check (role in ('EVENT_MANAGER','SCANNER_OPERATOR')),
  constraint staff_grant_ref  check (staff_ref ~ '^[A-Za-z0-9:_@.-]{3,200}$'),
  constraint staff_grant_revocation check ((revoked_at is null) = (revoked_by is null))
);
create unique index if not exists event_staff_grants_active
  on ticketing.event_staff_grants (event_id, staff_ref, role) where revoked_at is null;

-- ── Scanner devices ─────────────────────────────────────────────────────────
create table if not exists ticketing.scanner_devices (
  id               uuid primary key default gen_random_uuid(),
  event_id         uuid not null references ticketing.events (id) on delete restrict,
  label            text not null,
  -- SHA-256 of the device secret. The secret itself is shown once, at
  -- registration, and never stored.
  secret_sha256    bytea not null,
  status           text not null default 'REGISTERED',
  authority_epoch  integer,
  registered_by    text not null,
  registered_at    timestamptz not null default now(),
  activated_by     text,
  activated_at     timestamptz,
  retired_by       text,
  retired_at       timestamptz,
  surrendered_at   timestamptz,
  -- What the DEVICE reported, and when. Server-recorded state lives elsewhere.
  acknowledged_pack_version integer,
  acknowledged_at  timestamptz,
  last_synced_sequence integer not null default 0,
  last_seen_at     timestamptz,

  constraint scanner_device_status check (status in ('REGISTERED','ACTIVE','SURRENDERED','RETIRED')),
  constraint scanner_device_label  check (char_length(label) between 1 and 80),
  constraint scanner_device_secret check (octet_length(secret_sha256) = 32),
  constraint scanner_device_epoch  check (
    (status = 'REGISTERED' and authority_epoch is null)
    or (status = 'RETIRED')
    or (status in ('ACTIVE','SURRENDERED') and authority_epoch between 1 and 2147483647)),
  constraint scanner_device_sequence check (last_synced_sequence >= 0),
  constraint scanner_device_epoch_unique unique (event_id, authority_epoch)
);

-- THE rule: at most one ACTIVE device per event.
create unique index if not exists scanner_devices_one_active
  on ticketing.scanner_devices (event_id) where status = 'ACTIVE';

create or replace function ticketing.scanner_device_guard() returns trigger
language plpgsql as $$
begin
  if new.id <> old.id or new.event_id <> old.event_id or new.secret_sha256 <> old.secret_sha256
     or new.registered_by <> old.registered_by or new.registered_at <> old.registered_at then
    raise exception 'scanner device identity is immutable' using errcode = 'check_violation';
  end if;
  if new.status is distinct from old.status then
    if not (
         (old.status = 'REGISTERED' and new.status in ('ACTIVE','RETIRED'))
      or (old.status = 'ACTIVE'     and new.status = 'SURRENDERED')
    ) then
      -- There is deliberately no ACTIVE -> RETIRED, ACTIVE -> REGISTERED or
      -- SURRENDERED -> ACTIVE. A lost phone is not replaced by editing a row.
      raise exception 'invalid scanner device transition % -> %', old.status, new.status
        using errcode = 'check_violation';
    end if;
  end if;
  if old.authority_epoch is not null and new.authority_epoch is distinct from old.authority_epoch then
    raise exception 'a device authority epoch never changes once assigned' using errcode = 'check_violation';
  end if;
  if new.last_synced_sequence < old.last_synced_sequence then
    raise exception 'last_synced_sequence cannot go backwards' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists scanner_devices_guard on ticketing.scanner_devices;
create trigger scanner_devices_guard before update on ticketing.scanner_devices
  for each row execute function ticketing.scanner_device_guard();

-- ── Packs: server-recorded, signed, immutable ───────────────────────────────
create table if not exists ticketing.scanner_packs (
  event_id        uuid not null references ticketing.events (id) on delete restrict,
  pack_version    integer not null,
  device_id       uuid not null references ticketing.scanner_devices (id) on delete restrict,
  authority_epoch integer not null,
  trust_domain    text not null,
  key_id          text not null references ticketing.ticket_signing_keys (key_id) on delete restrict,
  prepared_by     text not null,
  prepared_at     timestamptz not null,
  valid_from      timestamptz not null,
  valid_until     timestamptz not null,
  ticket_count    integer not null,
  tickets_sha256  text not null,
  document        jsonb not null,

  primary key (event_id, pack_version),
  constraint scanner_pack_version check (pack_version between 1 and 2147483647),
  constraint scanner_pack_domain  check (trust_domain = 'DEVELOPMENT'),
  constraint scanner_pack_window  check (valid_from < valid_until and prepared_at < valid_until),
  constraint scanner_pack_count   check (ticket_count between 0 and 1000000),
  constraint scanner_pack_hash    check (tickets_sha256 ~ '^[0-9a-f]{64}$'),
  constraint scanner_pack_doc     check (jsonb_typeof(document) = 'object'
                                         and document ->> 'format' = 'ACQP1'
                                         and document ->> 'trustDomain' = 'DEVELOPMENT')
);

create or replace function ticketing.scanner_pack_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'scanner packs are immutable; prepare a new version instead' using errcode = 'check_violation';
end
$$;
drop trigger if exists scanner_packs_immutable on ticketing.scanner_packs;
create trigger scanner_packs_immutable before update or delete on ticketing.scanner_packs
  for each row execute function ticketing.scanner_pack_immutable();

-- ── Admissions: at most one per ticket ──────────────────────────────────────
create table if not exists ticketing.ticket_admissions (
  record_id       uuid primary key,
  event_id        uuid not null references ticketing.events (id) on delete restrict,
  ticket_id       uuid not null references ticketing.tickets (id) on delete restrict,
  device_id       uuid not null references ticketing.scanner_devices (id) on delete restrict,
  authority_epoch integer not null,
  pack_version    integer not null,
  sequence        integer not null,
  -- The DEVICE's clock. Reported, not proven — like client_captured_at.
  admitted_at     timestamptz not null,
  received_at     timestamptz not null default now(),

  constraint admission_one_per_ticket unique (ticket_id),
  constraint admission_sequence check (sequence >= 1),
  constraint admission_pack foreign key (event_id, pack_version)
    references ticketing.scanner_packs (event_id, pack_version) on delete restrict
);
create unique index if not exists ticket_admissions_device_sequence
  on ticketing.ticket_admissions (device_id, sequence);

-- ── Conflicts: a second admission record for an already-admitted ticket ─────
create table if not exists ticketing.admission_conflicts (
  record_id           uuid primary key,
  event_id            uuid not null references ticketing.events (id) on delete restrict,
  ticket_id           uuid not null references ticketing.tickets (id) on delete restrict,
  device_id           uuid not null references ticketing.scanner_devices (id) on delete restrict,
  authority_epoch     integer not null,
  pack_version        integer not null,
  sequence            integer not null,
  admitted_at         timestamptz not null,
  received_at         timestamptz not null default now(),
  existing_record_id  uuid not null references ticketing.ticket_admissions (record_id) on delete restrict,
  resolution_note     text,
  resolved_by         text,
  resolved_at         timestamptz,

  constraint conflict_sequence check (sequence >= 1),
  constraint conflict_resolution check (
    (resolved_at is null) = (resolved_by is null)
    and (resolved_at is null) = (resolution_note is null)),
  constraint conflict_note_len check (resolution_note is null or char_length(resolution_note) between 1 and 1000)
);
create unique index if not exists admission_conflicts_device_sequence
  on ticketing.admission_conflicts (device_id, sequence);

-- Admissions and conflicts are evidence: no deletes, and only a conflict's
-- resolution may be written after insert.
create or replace function ticketing.admission_evidence_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'admission evidence cannot be deleted' using errcode = 'check_violation';
  end if;
  if tg_table_name = 'ticket_admissions' then
    raise exception 'admission records are immutable' using errcode = 'check_violation';
  end if;
  if old.resolved_at is not null then
    raise exception 'a resolved conflict cannot be changed' using errcode = 'check_violation';
  end if;
  if (new.record_id, new.event_id, new.ticket_id, new.device_id, new.authority_epoch, new.pack_version,
      new.sequence, new.admitted_at, new.received_at, new.existing_record_id)
     is distinct from
     (old.record_id, old.event_id, old.ticket_id, old.device_id, old.authority_epoch, old.pack_version,
      old.sequence, old.admitted_at, old.received_at, old.existing_record_id) then
    raise exception 'only a conflict resolution may be recorded' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
drop trigger if exists ticket_admissions_guard on ticketing.ticket_admissions;
create trigger ticket_admissions_guard before update or delete on ticketing.ticket_admissions
  for each row execute function ticketing.admission_evidence_guard();
drop trigger if exists admission_conflicts_guard on ticketing.admission_conflicts;
create trigger admission_conflicts_guard before update or delete on ticketing.admission_conflicts
  for each row execute function ticketing.admission_evidence_guard();

-- ── Checkout-deadline reconciliation ────────────────────────────────────────
-- When the checkout deadline has passed, the worker asks the payment provider
-- about every order of the event that still has an open payment, and records
-- what it found here (a separate table, so it does not bump the event's
-- version). The worker still may NOT write the payment record (see
-- restricted-roles.test.js): a success the provider reports is counted as
-- `provider_succeeded` and recorded by the booking service when staff reconcile.
-- It releases nothing: an unresolved payment stays unresolved and blocks pack
-- preparation until a person resolves it.
create table if not exists ticketing.event_checkout_reconciliations (
  event_id        uuid primary key references ticketing.events (id) on delete restrict,
  reconciled_at   timestamptz not null,
  orders_checked  integer not null,
  settled         integer not null,
  still_open      integer not null,
  provider_succeeded integer not null default 0,
  checked_by      text not null,

  constraint checkout_reconciliation_counts check (orders_checked >= 0 and settled >= 0 and still_open >= 0
                                                   and provider_succeeded >= 0),
  constraint checkout_reconciliation_by check (checked_by in ('WORKER','BOOKING_SERVICE'))
);

-- ── Privileges ──────────────────────────────────────────────────────────────
grant select, insert on ticketing.event_staff_grants to ticketing_api;
grant update (revoked_by, revoked_at) on ticketing.event_staff_grants to ticketing_api;
grant select, insert on ticketing.scanner_devices to ticketing_api;
grant update (status, authority_epoch, activated_by, activated_at, retired_by, retired_at, surrendered_at,
              acknowledged_pack_version, acknowledged_at, last_synced_sequence, last_seen_at)
  on ticketing.scanner_devices to ticketing_api;
grant select, insert on ticketing.scanner_packs, ticketing.ticket_admissions, ticketing.admission_conflicts
  to ticketing_api;
grant update (resolution_note, resolved_by, resolved_at) on ticketing.admission_conflicts to ticketing_api;
-- The SALES_CLOSED transition fires the stamping trigger; the API role needs no
-- direct write on sales_closed_at (the trigger sets it on the row being updated).

grant select on ticketing.event_staff_grants, ticketing.scanner_devices, ticketing.scanner_packs,
                ticketing.ticket_admissions, ticketing.admission_conflicts
  to ticketing_worker, ticketing_readonly;
grant select on ticketing.event_checkout_reconciliations to ticketing_readonly;
grant select, insert, update on ticketing.event_checkout_reconciliations to ticketing_worker;
grant select, insert, update on ticketing.event_checkout_reconciliations to ticketing_api;

commit;
