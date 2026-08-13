-- 0030 — Accqui Move-In: property proximity gate + capture sessions.
--
-- STATUS: pending apply. Run via Supabase MCP apply_migration (it registers the
-- ledger entry), then verify with scripts/verify-0030-rls.sql.
--
-- SCOPE (Prompt 3 only). The trust boundary: a server-authoritative proximity
-- decision, its provenance, and the capture session that decision creates. It
-- deliberately does NOT create: property_media, storage buckets, findings,
-- evidence requests, AI job/run tables, report snapshots, or property issues.
-- NO EVIDENCE MEDIA IS PERSISTED BY THIS MILESTONE.
--
-- It does NOT touch storage.*, move_in_* (frozen V1), or any 0027/0029 table
-- except by referencing them. Purely additive.
--
-- ── THE PRODUCT RULE THIS ENCODES ─────────────────────────────────────────
-- The EXISTENCE of a capture_sessions row IS the record that the gate passed.
-- There is deliberately no is_verified / is_official / location_checked column:
-- a boolean can be false and still leave a usable row, which is precisely the
-- "second-class capture" the product forbids. No pass, no session.
--
-- ── LOCATION PRIVACY ──────────────────────────────────────────────────────
-- Precise coordinates exist in exactly ONE table, capture_gate_attempt_location,
-- which is RLS-enabled with ZERO policies (deny-all, service-role only).
-- capture_gate_attempts holds the DECISION — what happened, when, under which
-- rule — and no coordinates at all, so it can be read and reasoned about without
-- exposing anyone's position.
--
-- EXPECTED OBJECTS AFTER APPLY:
--   3 tables, 3 functions, 3 row triggers, 3 RLS-enabled tables, 1 SELECT policy.

begin;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. capture_gate_attempts — the DECISION record. No coordinates.
-- ════════════════════════════════════════════════════════════════════════════
-- One row per meaningful server-side proximity attempt, including failures:
-- failures are the interesting ones for diagnosing friction (poor indoor GPS,
-- a missing anchor) and they cost nothing to keep because they carry no location.
create table if not exists public.capture_gate_attempts (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null,
  inspection_id uuid not null,
  inspection_participant_id uuid not null,
  property_occupancy_id uuid not null,

  result text not null check (result in (
    'PROXIMITY_PASSED',
    'PROXIMITY_FAILED_DISTANCE',
    'PROXIMITY_FAILED_ACCURACY',
    'PROXIMITY_PERMISSION_DENIED',
    'PROXIMITY_NO_PROPERTY_ANCHOR',
    'PROXIMITY_SESSION_EXPIRED'
  )),

  -- Decision inputs/outputs, WITHOUT position. These are metres, not places:
  -- they say how good the fix was and how far it was, never where.
  reported_accuracy_metres numeric(8,2)
    check (reported_accuracy_metres is null or reported_accuracy_metres >= 0),
  calculated_distance_metres numeric(10,2)
    check (calculated_distance_metres is null or calculated_distance_metres >= 0),
  effective_radius_metres numeric(8,2)
    check (effective_radius_metres is null or effective_radius_metres >= 0),

  -- Which rule produced this. Persisted so an old decision stays interpretable
  -- under the rule that made it rather than being re-read under today's.
  algorithm_version integer not null check (algorithm_version >= 1),

  -- SERVER time is the one we assert. client_observed_at is what the device
  -- claimed and is stored as a claim, never used to decide anything.
  attempted_at timestamptz not null default now(),
  client_observed_at timestamptz,

  created_at timestamptz not null default now(),

  -- A PASSED decision must carry the numbers that justify it, so it can be
  -- recomputed later. A permission-denied or no-anchor attempt legitimately has
  -- none of them.
  constraint gate_passed_is_justified check (
    result <> 'PROXIMITY_PASSED'
    or (calculated_distance_metres is not null
        and effective_radius_metres is not null
        and reported_accuracy_metres is not null
        and calculated_distance_metres <= effective_radius_metres)
  ),

  -- Same property, same inspection, same participant — structurally.
  constraint gate_inspection_same_property
    foreign key (inspection_id, property_id)
    references public.property_inspections (id, property_id) on delete cascade,
  constraint gate_participant_same_inspection
    foreign key (inspection_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete cascade,
  constraint gate_occupancy_same_property
    foreign key (property_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete cascade,

  -- Composite parents for the location child and the session.
  constraint gate_id_participant_uq unique (id, inspection_participant_id),
  constraint gate_id_result_uq unique (id, result)
);

create index if not exists capture_gate_attempts_inspection_idx
  on public.capture_gate_attempts (inspection_id, attempted_at desc);
create index if not exists capture_gate_attempts_participant_idx
  on public.capture_gate_attempts (inspection_participant_id, attempted_at desc);
-- Supports a future retention purge of the location child by age.
create index if not exists capture_gate_attempts_attempted_at_idx
  on public.capture_gate_attempts (attempted_at);

-- ════════════════════════════════════════════════════════════════════════════
-- 2. capture_gate_attempt_location — THE DENY-ALL TABLE
-- ════════════════════════════════════════════════════════════════════════════
-- The ONLY place precise coordinates exist. RLS on, ZERO policies: no
-- authenticated role can reach it by any route, including the renter whose
-- position it is. Reads happen service-role-side through a narrow helper that
-- writes an audit row recording WHO/WHEN/WHY — never the values.
--
-- One row per attempt, and only when a position actually existed: a
-- permission-denied attempt has no child, because there is nothing to record and
-- fabricating a coordinate to satisfy a schema would be worse than useless.
--
-- RETENTION: rows are deletable by age via the parent's attempted_at, and cascade
-- from the attempt. The production retention period is NOT set here — see
-- CAPTURE_LOCATION_RETENTION_DAYS in the architecture doc and the launch-readiness
-- checklist. The schema is shaped so a purge is a bounded DELETE, not a migration.
create table if not exists public.capture_gate_attempt_location (
  capture_gate_attempt_id uuid primary key
    references public.capture_gate_attempts(id) on delete cascade,

  device_latitude numeric(9,6) not null check (device_latitude between -90 and 90),
  device_longitude numeric(9,6) not null check (device_longitude between -180 and 180),
  property_latitude_used numeric(9,6) not null check (property_latitude_used between -90 and 90),
  property_longitude_used numeric(9,6) not null check (property_longitude_used between -180 and 180),

  reported_accuracy_metres numeric(8,2) not null check (reported_accuracy_metres >= 0),
  calculated_distance_metres numeric(10,2) not null check (calculated_distance_metres >= 0),
  effective_radius_metres numeric(8,2) not null check (effective_radius_metres >= 0),
  anchor_quality_used text not null
    check (anchor_quality_used in ('ROOFTOP','APPROXIMATE','POSTCODE_CENTROID','NONE')),

  created_at timestamptz not null default now()
);

create index if not exists capture_gate_attempt_location_created_idx
  on public.capture_gate_attempt_location (created_at);

-- The child's numbers must agree with the parent's. Otherwise the readable
-- decision record and the private provenance could tell different stories, and
-- the readable one is what anybody would actually look at.
create or replace function public.capture_location_agrees_with_attempt()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_result text;
  v_dist numeric;
  v_radius numeric;
  v_acc numeric;
begin
  select a.result, a.calculated_distance_metres, a.effective_radius_metres,
         a.reported_accuracy_metres
    into v_result, v_dist, v_radius, v_acc
  from public.capture_gate_attempts a
  where a.id = new.capture_gate_attempt_id;

  if v_result is null then
    raise exception 'gate attempt % does not exist', new.capture_gate_attempt_id
      using errcode = '23503';
  end if;

  -- An attempt with no position (permission denied) must not acquire one.
  if v_result = 'PROXIMITY_PERMISSION_DENIED' then
    raise exception 'a permission-denied attempt must not carry a location row'
      using errcode = '23514';
  end if;

  if v_dist is distinct from new.calculated_distance_metres
     or v_radius is distinct from new.effective_radius_metres
     or v_acc is distinct from new.reported_accuracy_metres then
    raise exception 'capture_gate_attempt_location disagrees with its attempt'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists capture_gate_attempt_location_agrees on public.capture_gate_attempt_location;
create trigger capture_gate_attempt_location_agrees
  before insert or update on public.capture_gate_attempt_location
  for each row execute function public.capture_location_agrees_with_attempt();

-- ════════════════════════════════════════════════════════════════════════════
-- 3. capture_sessions
-- ════════════════════════════════════════════════════════════════════════════
-- PARTICIPANT-scoped, not property-scoped: a four-person household runs four
-- independent sessions at once, and there is deliberately no global property
-- capture lock. NOT room-scoped either — a session grants no room authority.
create table if not exists public.capture_sessions (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null,
  inspection_id uuid not null,
  inspection_participant_id uuid not null,
  property_occupancy_id uuid not null,
  gate_attempt_id uuid not null,
  -- Denormalised copy of the attempt's result, pinned to 'PROXIMITY_PASSED' by
  -- CHECK. It exists solely to give the composite FK below something to
  -- reference, making "this session cites a PASSED attempt" structural rather
  -- than trigger-enforced. It is not state and nothing reads it as state.
  gate_result text not null default 'PROXIMITY_PASSED'
    check (gate_result = 'PROXIMITY_PASSED'),

  status text not null default 'ACTIVE'
    check (status in ('ACTIVE','EXPIRED','CLOSED')),

  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  closed_at timestamptz,
  last_rechecked_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint session_expires_after_start check (expires_at > started_at),
  -- Ceiling, not policy. The product TTL is 30 minutes
  -- (MOVE_IN_CAPTURE_SESSION_TTL_MINUTES); this is the backstop that stops a
  -- service bug minting an all-day capture authority from one location check.
  constraint session_ttl_bounded
    check (expires_at <= started_at + interval '2 hours'),
  constraint session_closed_coherent
    check ((status = 'CLOSED') = (closed_at is not null)),

  constraint session_inspection_same_property
    foreign key (inspection_id, property_id)
    references public.property_inspections (id, property_id) on delete cascade,
  constraint session_participant_same_inspection
    foreign key (inspection_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete cascade,
  constraint session_occupancy_same_property
    foreign key (property_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete cascade,
  -- The session's gate attempt must belong to the SAME participant. Without the
  -- composite, a session could cite somebody else's successful check.
  constraint session_gate_same_participant
    foreign key (gate_attempt_id, inspection_participant_id)
    references public.capture_gate_attempts (id, inspection_participant_id)
    on delete no action,
  -- ...and that attempt must have PASSED. Enforced by composite FK against the
  -- (id, result) parent rather than a trigger, so it is structural: a session
  -- citing a FAILED attempt is unrepresentable.
  constraint session_gate_passed
    foreign key (gate_attempt_id, gate_result)
    references public.capture_gate_attempts (id, result) on delete no action
);

-- ONE ACTIVE SESSION per participant per inspection. Retrying "Check location"
-- must not mint a pile of sessions; the service reuses a still-valid one and
-- this is the guarantee behind that.
create unique index if not exists capture_sessions_one_active
  on public.capture_sessions (inspection_id, inspection_participant_id)
  where status = 'ACTIVE';

create index if not exists capture_sessions_participant_idx
  on public.capture_sessions (inspection_participant_id, started_at desc);
create index if not exists capture_sessions_expiry_idx
  on public.capture_sessions (expires_at) where status = 'ACTIVE';

drop trigger if exists capture_sessions_set_updated_at on public.capture_sessions;
create trigger capture_sessions_set_updated_at
  before update on public.capture_sessions
  for each row execute function public.set_updated_at();

-- Identity is immutable: re-pointing a live session at another participant,
-- inspection or gate attempt would launder authority.
create or replace function public.capture_session_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE' then
    if new.property_id is distinct from old.property_id
       or new.inspection_id is distinct from old.inspection_id
       or new.inspection_participant_id is distinct from old.inspection_participant_id
       or new.property_occupancy_id is distinct from old.property_occupancy_id
       or new.gate_attempt_id is distinct from old.gate_attempt_id
       or new.started_at is distinct from old.started_at then
      raise exception 'capture_sessions identity columns are immutable'
        using errcode = '23514';
    end if;
    -- A session may never be extended. Re-checking creates the next session; it
    -- does not walk this one forward, or the TTL would mean nothing.
    if new.expires_at is distinct from old.expires_at then
      raise exception 'capture_sessions.expires_at is immutable — re-check instead'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists capture_sessions_guard on public.capture_sessions;
create trigger capture_sessions_guard
  before insert or update on public.capture_sessions
  for each row execute function public.capture_session_guard();

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Own-session read helper
-- ════════════════════════════════════════════════════════════════════════════
-- Deliberately narrower than can_view_property_inspection: a housemate may see
-- the inspection, but must NOT see another person's capture-session diagnostics.
create or replace function public.owns_capture_session(p_occupancy_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1 from public.property_occupancies o
    where o.id = p_occupancy_id
      and o.user_id = auth.uid()
      and o.status in ('ACTIVE','ENDED')
  );
$function$;

revoke execute on function public.owns_capture_session(uuid) from public, anon;
grant execute on function public.owns_capture_session(uuid) to authenticated, service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. RLS
-- ════════════════════════════════════════════════════════════════════════════
alter table public.capture_gate_attempts          enable row level security;
alter table public.capture_gate_attempt_location  enable row level security;
alter table public.capture_sessions               enable row level security;

-- capture_gate_attempt_location: RLS ENABLED, ZERO POLICIES. Deny-all.
-- DO NOT ADD A POLICY HERE. This is the only table holding precise coordinates.

-- capture_gate_attempts: server-only. The UI never needs raw attempts — the
-- server action returns the decision it just made. Zero policies keeps the
-- distance/accuracy diagnostics away from housemates too.

-- capture_sessions: a participant may read their OWN session, so the UI can show
-- "capture session active" and roughly how long is left. Not other people's.
drop policy if exists "participants read their own capture session" on public.capture_sessions;
create policy "participants read their own capture session" on public.capture_sessions
  for select to authenticated
  using (public.owns_capture_session(property_occupancy_id));

commit;

-- ════════════════════════════════════════════════════════════════════════════
-- VERIFICATION — run AFTER apply.
-- ════════════════════════════════════════════════════════════════════════════
-- Tables (expect 3):
--   select count(*) from pg_tables where schemaname='public' and tablename in
--     ('capture_gate_attempts','capture_gate_attempt_location','capture_sessions');
--
-- RLS enabled (expect 3), policies (expect 1, on capture_sessions only):
--   select tablename, count(*) from pg_policies where schemaname='public'
--     and tablename in ('capture_gate_attempts','capture_gate_attempt_location','capture_sessions')
--   group by tablename;
--   -- capture_gate_attempt_location and capture_gate_attempts MUST NOT APPEAR.
--
-- Functions (expect 3):
--   select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--   where n.nspname='public' and p.proname in ('owns_capture_session',
--     'capture_session_guard','capture_location_agrees_with_attempt');
--
-- Column counts:
--   select table_name, count(*) from information_schema.columns
--   where table_schema='public' and table_name in
--     ('capture_gate_attempts','capture_gate_attempt_location','capture_sessions')
--   group by table_name order by table_name;
--   -- expect: capture_gate_attempt_location 10, capture_gate_attempts 13,
--   --         capture_sessions 14
--
-- NO composite SET NULL (the 0027/0029 lesson) — expect 0:
--   select count(*) from pg_constraint con join pg_class rel on rel.oid=con.conrelid
--   where rel.relname in ('capture_gate_attempts','capture_gate_attempt_location','capture_sessions')
--     and con.contype='f' and con.confdeltype='n' and array_length(con.conkey,1) > 1;
--
-- NOTHING from later milestones (expect 0):
--   select count(*) from pg_tables where schemaname='public' and tablename in
--     ('property_media','property_findings','report_snapshots','evidence_requests');
--
-- Then run scripts/verify-0030-rls.sql.
