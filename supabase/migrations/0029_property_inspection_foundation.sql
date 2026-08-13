-- 0029 — Accqui Move-In: property inspection foundation.
--
-- STATUS: pending apply. Run via Supabase MCP apply_migration (preferred — it
-- registers the ledger entry) or the SQL editor, then verify with
-- scripts/verify-0029-rls.sql.
--
-- SCOPE (Prompt 2 only). Inspections, participants and per-room progress. It
-- deliberately does NOT create: capture gate attempts, capture sessions,
-- property_media, findings, evidence requests, AI job/run tables, report
-- snapshots, or any storage object. Those are later migrations.
--
-- It does NOT touch storage.*, move_in_* (frozen V1), or any 0027/0028 table
-- except by referencing them. It is purely additive.
--
-- ARCHITECTURE (docs/architecture/move-in-phase-1.md):
--   An inspection belongs to the PHYSICAL PROPERTY. tenancy_id is never
--   consulted — a room-by-room HMO has three tenancies and ONE household, and
--   they must collaborate on one inspection.
--
-- CASE CONVENTION: UPPERCASE for behaviour-gating vocabularies, lowercase for
--   descriptive taxonomies. Same rule as 0027/0028.
--
-- EXPECTED OBJECTS AFTER APPLY:
--   3 tables, 5 functions, 6 row triggers, 3 RLS-enabled tables, 3 SELECT policies.

begin;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. property_inspections
-- ════════════════════════════════════════════════════════════════════════════
create table if not exists public.property_inspections (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,

  -- Generic enough for MOVE_OUT / PERIODIC / REPAIR later; only MOVE_IN is
  -- supported in Phase 1, and the CHECK says so rather than accepting values no
  -- code path can produce.
  inspection_type text not null default 'MOVE_IN'
    check (inspection_type in ('MOVE_IN')),

  status text not null default 'DRAFT'
    check (status in ('DRAFT','READY','IN_PROGRESS','REVIEW','COMPLETED','CANCELLED')),

  -- ── THE BOUNDED WINDOW (security critical) ──
  -- Both NOT NULL, deliberately. An open-ended window is what let a much later
  -- occupant overlap an inspection opened years earlier, which is the Prompt 0.2
  -- blocker this closes permanently. The upper bound is a database invariant so
  -- it holds against the service role and any future code path.
  window_starts_at timestamptz not null,
  window_ends_at timestamptz not null,

  created_by_occupancy_id uuid not null,

  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,

  -- Which generation of the inspection rules produced this row. Lets a later
  -- change to completeness/window policy be reasoned about historically instead
  -- of silently reinterpreting old inspections.
  inspection_contract_version integer not null default 1
    check (inspection_contract_version >= 1),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint inspection_window_ordered check (window_ends_at > window_starts_at),
  -- Hard ceiling. Mirrors MOVE_IN_INSPECTION_MAX_WINDOW_DAYS in
  -- src/lib/property/inspection.ts. Prevents an inspection opened today from
  -- granting collaboration visibility years later.
  constraint inspection_window_bounded
    check (window_ends_at <= window_starts_at + interval '90 days'),

  -- Status/timestamp coherence. Impossible states are impossible in the
  -- database; the ALLOWED TRANSITION GRAPH lives in TypeScript, because a
  -- trigger per edge would be spaghetti for no extra safety.
  constraint inspection_completed_coherent
    check ((status = 'COMPLETED') = (completed_at is not null)),
  constraint inspection_cancelled_coherent
    check ((status = 'CANCELLED') = (cancelled_at is not null)),
  constraint inspection_started_coherent
    check (status not in ('IN_PROGRESS','REVIEW','COMPLETED') or started_at is not null),

  -- Composite parent so children can carry property_id and have Postgres
  -- enforce same-property, rather than a trigger or application discipline.
  constraint inspections_id_property_uq unique (id, property_id)
);

create index if not exists property_inspections_property_idx
  on public.property_inspections (property_id, window_starts_at desc);
create index if not exists property_inspections_status_idx
  on public.property_inspections (status);

-- At most ONE live MOVE_IN inspection per property. A cancelled or completed one
-- does not block starting another.
create unique index if not exists property_inspections_one_live_move_in
  on public.property_inspections (property_id)
  where inspection_type = 'MOVE_IN'
    and status in ('DRAFT','READY','IN_PROGRESS','REVIEW');

drop trigger if exists property_inspections_set_updated_at on public.property_inspections;
create trigger property_inspections_set_updated_at
  before update on public.property_inspections
  for each row execute function public.set_updated_at();

-- ════════════════════════════════════════════════════════════════════════════
-- 2. inspection_participants
-- ════════════════════════════════════════════════════════════════════════════
-- Identity is the OCCUPANCY, never a bare user_id: the same person may occupy
-- the same property in two separate periods, and those are two different
-- participants with two different temporal entitlements.
create table if not exists public.inspection_participants (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null,
  property_id uuid not null,
  property_occupancy_id uuid not null,

  role text not null default 'CONTRIBUTOR'
    check (role in ('LEAD','CONTRIBUTOR')),
  status text not null default 'ACTIVE'
    check (status in ('ACTIVE','SUBMITTED','LEFT','REVOKED')),

  joined_at timestamptz not null default now(),
  submitted_at timestamptz,
  left_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint participant_submitted_coherent
    check ((status = 'SUBMITTED') = (submitted_at is not null)),
  constraint participant_left_coherent
    check (status <> 'LEFT' or left_at is not null),

  -- Same-property AND same-inspection, structurally.
  constraint participant_inspection_same_property
    foreign key (inspection_id, property_id)
    references public.property_inspections (id, property_id) on delete cascade,
  constraint participant_occupancy_same_property
    foreign key (property_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete cascade,

  -- Composite parent so a room's assignee must belong to the SAME inspection.
  constraint participants_id_inspection_uq unique (id, inspection_id)
);

-- One participant row per occupancy per inspection.
create unique index if not exists inspection_participants_occupancy_uq
  on public.inspection_participants (inspection_id, property_occupancy_id);

create index if not exists inspection_participants_inspection_idx
  on public.inspection_participants (inspection_id);

drop trigger if exists inspection_participants_set_updated_at on public.inspection_participants;
create trigger inspection_participants_set_updated_at
  before update on public.inspection_participants
  for each row execute function public.set_updated_at();

-- ── Temporal eligibility, enforced in the database ─────────────────────────
-- A participant's occupancy period must OVERLAP the inspection window. This is
-- the rule that stops a later occupant joining an earlier inspection merely
-- because they now live at the property. The service layer checks it too, for a
-- useful error message; this is the guarantee.
create or replace function public.inspection_participant_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_occ_start date;
  v_occ_end date;
  v_win tstzrange;
  v_status text;
begin
  -- Only validate when the identity or the inspection changes; ordinary
  -- lifecycle updates (status -> SUBMITTED/LEFT) must not re-litigate it.
  if tg_op = 'UPDATE'
     and new.property_occupancy_id is not distinct from old.property_occupancy_id
     and new.inspection_id is not distinct from old.inspection_id then
    return new;
  end if;

  select o.starts_on, o.ends_on, o.status
    into v_occ_start, v_occ_end, v_status
  from public.property_occupancies o
  where o.id = new.property_occupancy_id;

  if v_occ_start is null then
    raise exception 'occupancy % does not exist', new.property_occupancy_id
      using errcode = '23503';
  end if;

  -- PENDING and REVOKED occupancies are not participants.
  if v_status not in ('ACTIVE','ENDED') then
    raise exception 'occupancy % is not eligible to participate (status %)',
      new.property_occupancy_id, v_status
      using errcode = '23514';
  end if;

  select tstzrange(i.window_starts_at, i.window_ends_at, '[)')
    into v_win
  from public.property_inspections i
  where i.id = new.inspection_id;

  if v_win is null then
    raise exception 'inspection % does not exist', new.inspection_id
      using errcode = '23503';
  end if;

  if not (public.occupancy_period(v_occ_start, v_occ_end) && v_win) then
    raise exception
      'occupancy % does not overlap the inspection window — joining a property later does not backdate access',
      new.property_occupancy_id
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists inspection_participants_guard on public.inspection_participants;
create trigger inspection_participants_guard
  before insert or update on public.inspection_participants
  for each row execute function public.inspection_participant_guard();

-- ════════════════════════════════════════════════════════════════════════════
-- 3. inspection_rooms
-- ════════════════════════════════════════════════════════════════════════════
-- The state of ONE physical room in ONE inspection. Distinct from
-- property_rooms, which describes the dwelling itself.
--
-- SNAPSHOTTING: scope, display_name and room_type are copied at creation.
--   * room_scope is SECURITY-RELEVANT — it decides who may claim the room, and
--     it must not change under a running inspection because someone edited the
--     property.
--   * display_name / room_type keep a historical inspection readable as it was,
--     rather than re-rendering under today's labels.
-- Nothing else is duplicated: this is the minimum needed for security and for
-- honest historical rendering.
create table if not exists public.inspection_rooms (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null,
  property_id uuid not null,
  property_room_id uuid not null,

  -- Pinned at creation. NEVER re-derived from property_rooms at read time.
  room_scope text not null check (room_scope in ('SHARED','PRIVATE')),
  display_name_snapshot text not null
    check (char_length(display_name_snapshot) between 1 and 80),
  room_type_snapshot text not null,

  status text not null default 'NOT_STARTED'
    check (status in ('NOT_STARTED','IN_PROGRESS','NEEDS_REVIEW','COMPLETE','SKIPPED')),

  -- ── Lightweight claim, NOT a lock ──
  -- A crashed browser must not leave a room "being scanned" forever, so a claim
  -- expires. Claims are workflow coordination only; they confer no evidence
  -- rights, now or later.
  assigned_participant_id uuid,
  claimed_at timestamptz,
  claim_expires_at timestamptz,

  started_at timestamptz,
  completed_at timestamptz,

  -- Skipping is explicit and must be accepted by a LEAD before the inspection
  -- can finish. A silent skip would look like coverage.
  skip_reason text check (skip_reason is null or char_length(skip_reason) between 1 and 300),
  skipped_by_participant_id uuid,
  skipped_at timestamptz,
  skip_accepted_at timestamptz,
  skip_accepted_by_participant_id uuid,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint inspection_room_complete_coherent
    check ((status = 'COMPLETE') = (completed_at is not null)),
  constraint inspection_room_skip_coherent
    check ((status = 'SKIPPED') = (skipped_at is not null)),
  constraint inspection_room_skip_reason_present
    check (status <> 'SKIPPED' or skip_reason is not null),
  constraint inspection_room_skip_accept_coherent
    check (skip_accepted_at is null or status = 'SKIPPED'),
  -- A claim is all-or-nothing: an assignee implies a live expiry stamp.
  constraint inspection_room_claim_coherent
    check ((assigned_participant_id is null) = (claim_expires_at is null)
           and (assigned_participant_id is null) = (claimed_at is null)),

  -- Same property AND same inspection, structurally. Cross-property room
  -- attachment is unrepresentable, not merely checked.
  constraint inspection_room_inspection_same_property
    foreign key (inspection_id, property_id)
    references public.property_inspections (id, property_id) on delete cascade,
  constraint inspection_room_room_same_property
    foreign key (property_room_id, property_id)
    references public.property_rooms (id, property_id) on delete cascade,
  -- The assignee must be a participant IN THIS INSPECTION.
  --
  -- ON DELETE NO ACTION, NOT set null. On a COMPOSITE foreign key, SET NULL
  -- nulls EVERY column in the key — including inspection_id, which is NOT NULL —
  -- so deleting a participant would abort with a confusing not-null violation.
  -- (This is the exact bug 0027 shipped with and 0028 corrected; it is repeated
  -- here so it is not rediscovered a third time.)
  --
  -- NO ACTION rather than RESTRICT is load-bearing: RESTRICT checks immediately,
  -- so deleting a PROPERTY — which cascades to inspections, occupancies,
  -- participants and inspection_rooms — could abort depending on cascade order.
  -- NO ACTION defers to end of statement, by which point the referencing
  -- inspection_rooms rows are gone too.
  --
  -- Nothing in the application deletes a participant anyway: removal is REVOKED,
  -- so provenance survives.
  constraint inspection_room_assignee_same_inspection
    foreign key (assigned_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete no action,
  constraint inspection_room_skipper_same_inspection
    foreign key (skipped_by_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete no action,
  constraint inspection_room_skip_accepter_same_inspection
    foreign key (skip_accepted_by_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete no action
);

-- One row per physical room per inspection.
create unique index if not exists inspection_rooms_room_uq
  on public.inspection_rooms (inspection_id, property_room_id);

create index if not exists inspection_rooms_inspection_idx
  on public.inspection_rooms (inspection_id);
create index if not exists inspection_rooms_claim_idx
  on public.inspection_rooms (claim_expires_at) where claim_expires_at is not null;

drop trigger if exists inspection_rooms_set_updated_at on public.inspection_rooms;
create trigger inspection_rooms_set_updated_at
  before update on public.inspection_rooms
  for each row execute function public.set_updated_at();

-- ── PRIVATE-ROOM CLAIM AUTHORITY, enforced in the database ─────────────────
-- Only the occupancy assigned that private room FOR A PERIOD OVERLAPPING THE
-- INSPECTION WINDOW may hold it. The temporal comparison is the point: asking
-- "who holds this room now?" would let a later reassignment reach back into a
-- running or historical inspection.
create or replace function public.inspection_room_claim_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_occ uuid;
  v_win tstzrange;
  v_ok boolean;
begin
  if new.assigned_participant_id is null then
    return new;
  end if;

  -- Shared rooms: any participant of this inspection may claim (the composite FK
  -- already guarantees the participant belongs to this inspection).
  if new.room_scope <> 'PRIVATE' then
    return new;
  end if;

  select p.property_occupancy_id into v_occ
  from public.inspection_participants p
  where p.id = new.assigned_participant_id;

  select tstzrange(i.window_starts_at, i.window_ends_at, '[)') into v_win
  from public.property_inspections i
  where i.id = new.inspection_id;

  select exists (
    select 1
    from public.room_occupancy_assignments a
    where a.room_id = new.property_room_id
      and a.property_occupancy_id = v_occ
      and public.occupancy_period(a.starts_on, a.ends_on) && v_win
  ) into v_ok;

  if not v_ok then
    raise exception
      'participant % is not the assigned occupant of private room % for this inspection window',
      new.assigned_participant_id, new.property_room_id
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists inspection_rooms_claim_guard on public.inspection_rooms;
create trigger inspection_rooms_claim_guard
  before insert or update on public.inspection_rooms
  for each row execute function public.inspection_room_claim_guard();

-- ── Room snapshot immutability ─────────────────────────────────────────────
-- Once an inspection is under way its room set is fixed. Editing property_rooms
-- must never silently rewrite what an inspection covered.
create or replace function public.inspection_room_snapshot_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE' then
    if new.inspection_id is distinct from old.inspection_id
       or new.property_room_id is distinct from old.property_room_id
       or new.property_id is distinct from old.property_id
       or new.room_scope is distinct from old.room_scope
       or new.room_type_snapshot is distinct from old.room_type_snapshot
       or new.display_name_snapshot is distinct from old.display_name_snapshot then
      raise exception 'inspection_rooms identity and snapshot columns are immutable'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists inspection_rooms_snapshot_guard on public.inspection_rooms;
create trigger inspection_rooms_snapshot_guard
  before update on public.inspection_rooms
  for each row execute function public.inspection_room_snapshot_guard();

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Access helper
-- ════════════════════════════════════════════════════════════════════════════
-- DELIBERATELY NARROW. The earlier architecture warned that a generic
-- can_view_inspection() keyed on property membership alone is too broad: it
-- would let a new occupant read every inspection the property ever had.
--
-- This requires BOTH:
--   (a) the viewer holds an occupancy at the inspection's property, and
--   (b) that occupancy's period OVERLAPS the inspection window.
--
-- tenancy_id is not consulted, so a room-by-room HMO's three tenancies
-- collaborate on one inspection.
create or replace function public.can_view_property_inspection(p_inspection_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1
    from public.property_inspections i
    join public.property_occupancies o
      on o.property_id = i.property_id
    where i.id = p_inspection_id
      and o.user_id = auth.uid()
      and o.status in ('ACTIVE','ENDED')
      and public.occupancy_period(o.starts_on, o.ends_on)
          && tstzrange(i.window_starts_at, i.window_ends_at, '[)')
  );
$function$;

revoke execute on function public.can_view_property_inspection(uuid) from public, anon;
grant execute on function public.can_view_property_inspection(uuid) to authenticated, service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 4b. Atomic creation RPC
-- ════════════════════════════════════════════════════════════════════════════
-- Creating an inspection is THREE inserts (inspection, LEAD participant, room
-- snapshot) that must all land or none. supabase-js cannot span a transaction,
-- and a compensating delete is not good enough here: a crash between the first
-- insert and the cleanup would leave a participant-less inspection that the
-- one-live-per-property unique index would then use to block every retry,
-- permanently. A function body is one transaction, so this cannot half-happen.
--
-- SECURITY DEFINER + granted to service_role ONLY. The browser cannot reach it
-- through PostgREST; the server action calls it after its own authority check.
-- It deliberately takes no status or type argument — MOVE_IN/DRAFT are the only
-- things it can produce.
create or replace function public.create_property_inspection(
  p_property_id uuid,
  p_occupancy_id uuid,
  p_window_starts_at timestamptz,
  p_window_ends_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_inspection uuid;
begin
  insert into public.property_inspections
    (property_id, inspection_type, status, window_starts_at, window_ends_at,
     created_by_occupancy_id)
  values
    (p_property_id, 'MOVE_IN', 'DRAFT', p_window_starts_at, p_window_ends_at,
     p_occupancy_id)
  returning id into v_inspection;

  -- The creator is the LEAD. The participant guard re-checks temporal
  -- eligibility here too, so an ineligible creator aborts the whole thing.
  insert into public.inspection_participants
    (inspection_id, property_id, property_occupancy_id, role, status)
  values
    (v_inspection, p_property_id, p_occupancy_id, 'LEAD', 'ACTIVE');

  -- SNAPSHOT the room set as it exists right now. Adding a room to the property
  -- later must not silently rewrite what this inspection covered.
  insert into public.inspection_rooms
    (inspection_id, property_id, property_room_id, room_scope,
     display_name_snapshot, room_type_snapshot)
  select v_inspection, p_property_id, r.id, r.scope, r.display_name, r.room_type
  from public.property_rooms r
  where r.property_id = p_property_id
    and r.status = 'ACTIVE';

  return v_inspection;
end;
$function$;

revoke execute on function public.create_property_inspection(uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_property_inspection(uuid, uuid, timestamptz, timestamptz)
  to service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. RLS
-- ════════════════════════════════════════════════════════════════════════════
-- Explicit on every table — the repo's auto-enable event trigger swallows its
-- exception and is a backstop, not a control.
alter table public.property_inspections    enable row level security;
alter table public.inspection_participants enable row level security;
alter table public.inspection_rooms        enable row level security;

-- READ-ONLY policies. Every write goes through a server action on the service
-- role after an in-code authority check, so PostgREST refuses direct writes.

drop policy if exists "overlapping occupants read inspection" on public.property_inspections;
create policy "overlapping occupants read inspection" on public.property_inspections
  for select to authenticated
  using (public.can_view_property_inspection(id));

drop policy if exists "overlapping occupants read participants" on public.inspection_participants;
create policy "overlapping occupants read participants" on public.inspection_participants
  for select to authenticated
  using (public.can_view_property_inspection(inspection_id));

drop policy if exists "overlapping occupants read inspection rooms" on public.inspection_rooms;
create policy "overlapping occupants read inspection rooms" on public.inspection_rooms
  for select to authenticated
  using (public.can_view_property_inspection(inspection_id));

commit;

-- ════════════════════════════════════════════════════════════════════════════
-- VERIFICATION — run AFTER apply.
-- ════════════════════════════════════════════════════════════════════════════
-- Tables (expect 3):
--   select count(*) from pg_tables where schemaname='public'
--     and tablename in ('property_inspections','inspection_participants','inspection_rooms');
--
-- RLS enabled (expect 3) and policies (expect 3):
--   select count(*) from pg_tables where schemaname='public' and rowsecurity=true
--     and tablename in ('property_inspections','inspection_participants','inspection_rooms');
--   select count(*) from pg_policies where schemaname='public'
--     and tablename in ('property_inspections','inspection_participants','inspection_rooms');
--
-- Functions (expect 5):
--   select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--   where n.nspname='public' and p.proname in ('can_view_property_inspection',
--     'create_property_inspection','inspection_participant_guard',
--     'inspection_room_claim_guard','inspection_room_snapshot_guard');
--
-- create_property_inspection must NOT be callable by authenticated (expect no
-- 'authenticated=X' in the ACL):
--   select proacl::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--   where n.nspname='public' and p.proname='create_property_inspection';
--
-- Column counts:
--   select table_name, count(*) from information_schema.columns
--   where table_schema='public' and table_name in
--     ('property_inspections','inspection_participants','inspection_rooms')
--   group by table_name order by table_name;
--   -- expect: inspection_participants 11, inspection_rooms 20,
--   --         property_inspections 13
--
-- Window bound is real (expect an error):
--   -- insert an inspection with window_ends_at = window_starts_at + 200 days
--
-- NOTHING from later milestones exists (expect 0):
--   select count(*) from pg_tables where schemaname='public' and tablename in
--     ('capture_sessions','capture_gate_attempts','property_media',
--      'property_findings','evidence_requests','report_snapshots');
--
-- Then run scripts/verify-0029-rls.sql.
