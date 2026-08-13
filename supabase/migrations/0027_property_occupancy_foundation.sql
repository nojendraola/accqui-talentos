-- 0027 — Accqui Move-In (property-first): property / occupancy / room foundation.
--
-- STATUS: pending apply. Run via the Supabase SQL editor (or MCP apply_migration)
-- BEFORE deploying the code that reads these tables, then register in the ledger
-- (see docs/DB_BASELINE.md).
--
-- SCOPE (Prompt 1 only). This file creates the property identity + collaboration
-- spine and nothing else. It deliberately does NOT create: property_inspections,
-- capture sessions, media, findings, AI tables, or reports. Those are later
-- migrations with their own first consumers.
--
-- It does NOT touch storage.objects, storage.buckets, or any move_in_* table.
-- V1 (migration 0012) is frozen and is not referenced here in any way.
--
-- ARCHITECTURE (see docs/architecture/move-in-phase-1.md):
--   property_id is the COLLABORATION BOUNDARY. tenancy_id is LEGAL LINEAGE and is
--   never an access input. A room-by-room HMO has one property, several
--   concurrent tenancies, and one collaborating household — so no predicate here
--   may assume "same tenancy = same household" or "different tenancy = no access".
--
-- JURISDICTION: Phase 1 is ENGLAND ONLY. country_code ('GB') and jurisdiction
--   ('ENGLAND') are separate columns on purpose: UK renting rules diverge by
--   jurisdiction, and jurisdiction is resolved ONCE at property creation and
--   persisted, never re-inferred downstream.
--
-- VOCABULARY: CHECK-backed text, not Postgres enums — repo convention since 0022,
--   and it avoids the non-transactional ALTER TYPE ... ADD VALUE trap.
--
-- CASE CONVENTION (property domain only, decided deliberately):
--   UPPERCASE for controlled vocabularies that GATE BEHAVIOUR — lifecycle status,
--   provenance, role, room scope, coordinate quality. These are read by policies,
--   guards and authorization code, and a silent case mismatch there is a security
--   bug rather than a cosmetic one.
--   lowercase for DESCRIPTIVE taxonomies that gate nothing — room_type,
--   tenancy_type. These are labels.
--   This diverges from the lowercase statuses in 0022–0026. That is intentional
--   and confined to the property tables: mixing cases WITHIN one domain is the
--   real hazard, and 0027 is unapplied so the choice is free now and costly later.
--
-- EXPECTED OBJECTS AFTER APPLY (verification queries at the foot of this file):
--   7 tables, 7 functions, 11 triggers, 7 RLS-enabled tables, 6 policies
--   (and ZERO policies on property_address_anchors — that is the deny-all table).

begin;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. Canonical occupancy-period arithmetic
-- ════════════════════════════════════════════════════════════════════════════
-- ends_on is the INCLUSIVE last day occupied ("term ends 31 August"), because
-- that is how a tenancy agreement and a human both state it. Every comparison
-- converts through THIS function and nowhere else, so an off-by-one can only
-- live in one place.
--
-- Half-open [) bounds are load-bearing: occupant A ending 31 Aug and occupant B
-- starting 1 Sep must NOT overlap. Closed bounds would manufacture a spurious
-- one-day co-residency and, once evidence access lands, leak across a turnover.
--
-- ends_on NULL = still resident = unbounded upper.
--
-- STABLE rather than IMMUTABLE: `AT TIME ZONE <name>` volatility is version
-- dependent and we have not confirmed it read-only here. STABLE is strictly
-- safe; it only forecloses indexing on the expression, which we do not do.
create or replace function public.occupancy_period(p_starts_on date, p_ends_on date)
returns tstzrange
language sql
stable
set search_path to ''
as $function$
  select tstzrange(
    (p_starts_on::timestamp) at time zone 'Europe/London',
    case
      when p_ends_on is null then null
      else ((p_ends_on + 1)::timestamp) at time zone 'Europe/London'
    end,
    '[)'
  );
$function$;

comment on function public.occupancy_period(date, date) is
  'Canonical occupancy period. ends_on is INCLUSIVE; the returned range is half-open [) in Europe/London so back-to-back occupancies do not overlap.';

-- ════════════════════════════════════════════════════════════════════════════
-- 2. Properties — the root entity
-- ════════════════════════════════════════════════════════════════════════════
create table if not exists public.properties (
  id uuid primary key default gen_random_uuid(),

  -- Identity is the normalised provider address, never the raw typed string.
  normalized_address text not null
    check (char_length(normalized_address) between 1 and 400),
  address_line1 text not null check (char_length(address_line1) between 1 and 200),
  address_line2 text check (address_line2 is null or char_length(address_line2) <= 200),
  post_town text check (post_town is null or char_length(post_town) <= 120),
  postcode text not null check (char_length(postcode) between 2 and 12),

  -- country_code is the STATE (ISO 3166-1 alpha-2). jurisdiction is the LEGAL
  -- SYSTEM. They are not the same thing and must not be conflated: England,
  -- Scotland, Wales and Northern Ireland all carry country_code 'GB'.
  country_code text not null default 'GB'
    check (country_code = upper(country_code) and char_length(country_code) = 2),

  -- Phase 1 accepts ENGLAND only. Adding a jurisdiction later is a deliberate
  -- one-line ALTER of this CHECK plus a product decision — never an implicit
  -- widening, and never re-derived inside a downstream feature.
  jurisdiction text not null check (jurisdiction in ('ENGLAND')),

  -- UPRN is the strongest UK property identifier but is NOT guaranteed present
  -- (dataset coverage varies). Its absence must never invalidate a property.
  uprn text check (uprn is null or char_length(uprn) <= 32),

  -- LIFECYCLE ONLY, never an authorization shortcut. ARCHIVED means the property
  -- stays in historical records but is out of normal new workflows; it does NOT
  -- mean "no longer readable". Evidence access has its own temporal and privacy
  -- rules and must never be short-circuited by reading this column.
  -- No speculative states (no DELETED_PENDING, no LOCKED) — nothing consumes them.
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ARCHIVED')),
  archived_at timestamptz,

  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- The stamp and the state cannot disagree.
  constraint properties_archived_coherent check (
    (status = 'ARCHIVED') = (archived_at is not null)
  )
);

-- NOTE: children reference properties(id) directly — the primary key is already
-- the parent key they need. The composite "(id, property_id)" parents further
-- down (tenancies, occupancies, rooms) are what enforce SAME-PROPERTY integrity.

create index if not exists properties_postcode_idx on public.properties (lower(postcode));
create index if not exists properties_created_by_idx on public.properties (created_by);
-- NON-UNIQUE on purpose. Assessed for Prompt 1.1 and deliberately NOT made
-- unique yet.
--
-- The data model would support it: a UPRN is assigned per addressable location,
-- so Flat 1 / Flat 2 / Flat 3 each carry their OWN distinct UPRN. A unique
-- constraint here would therefore NOT incorrectly merge flats — which is
-- exactly why a naive unique on postcode, normalized_address or coordinates
-- would be wrong and is not present either.
--
-- It is not added because the FAILURE MODE is wrong without a resolver. Today,
-- a second housemate creating the same address would hit a 23505 they cannot
-- act on: they have no occupancy at the existing property, so they cannot see
-- it, join it, or be told anything useful about it. A hard constraint would
-- turn a tolerable duplicate row into a dead end, and would also leak the
-- existence of a property to a stranger who guessed its address.
--
-- The constraint becomes correct at the PropertyResolver milestone, when a
-- conflict can be turned into "this property already exists — request to join".
-- Until then this index exists to make that lookup cheap.
-- Duplicate resolution remains a documented Phase 1 limitation.
create index if not exists properties_uprn_idx on public.properties (uprn) where uprn is not null;

drop trigger if exists properties_set_updated_at on public.properties;
create trigger properties_set_updated_at
  before update on public.properties
  for each row execute function public.set_updated_at();

-- ════════════════════════════════════════════════════════════════════════════
-- 3. Property address anchors — DENY-ALL child
-- ════════════════════════════════════════════════════════════════════════════
-- Precise coordinates are security-sensitive: they will anchor proximity
-- verification. They live in their own table with RLS ON and ZERO policies, so
-- no authenticated role can read them by any route. Property summary UI never
-- needs latitude/longitude, and later proximity services read this server-side
-- through a narrow helper on the service role.
--
-- Postgres RLS is ROW-level, not COLUMN-level — which is exactly why these are a
-- separate table rather than columns on properties.
create table if not exists public.property_address_anchors (
  property_id uuid primary key references public.properties(id) on delete cascade,

  provider text not null check (char_length(provider) between 1 and 40),
  provider_address_id text check (provider_address_id is null or char_length(provider_address_id) <= 64),
  uprn text check (uprn is null or char_length(uprn) <= 32),

  latitude numeric(9, 6) check (latitude is null or latitude between -90 and 90),
  longitude numeric(9, 6) check (longitude is null or longitude between -180 and 180),

  -- How good the fix is, computed by US from provider metadata — never accepted
  -- from a client. 'none' means we hold no usable coordinate; a property in that
  -- state simply cannot offer proximity capture later. We never fabricate one.
  coordinate_quality text not null default 'NONE'
    check (coordinate_quality in ('ROOFTOP', 'APPROXIMATE', 'POSTCODE_CENTROID', 'NONE')),
  coordinate_source text check (coordinate_source is null or char_length(coordinate_source) <= 80),

  resolver_version text not null default 'v1' check (char_length(resolver_version) <= 20),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Either we have a full coordinate pair or we have none. A half pair is a bug.
  constraint anchor_coord_pair check ((latitude is null) = (longitude is null)),
  -- Quality must be honest about whether a coordinate actually exists.
  constraint anchor_quality_coherent check (
    (coordinate_quality = 'NONE') = (latitude is null)
  )
);

drop trigger if exists property_address_anchors_set_updated_at on public.property_address_anchors;
create trigger property_address_anchors_set_updated_at
  before update on public.property_address_anchors
  for each row execute function public.set_updated_at();

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Tenancies — legal lineage, NOT the collaboration boundary
-- ════════════════════════════════════════════════════════════════════════════
create table if not exists public.tenancies (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,

  reference text check (reference is null or char_length(reference) <= 80),
  tenancy_type text check (
    tenancy_type is null
    or tenancy_type in ('sole', 'joint', 'room_only', 'licence', 'other')
  ),
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'ACTIVE', 'ENDED', 'CANCELLED')),

  starts_on date,
  ends_on date,

  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint tenancies_date_order check (
    ends_on is null or starts_on is null or ends_on >= starts_on
  ),
  -- Composite-FK parent so an occupancy's tenancy must belong to the SAME
  -- property. Enforced by Postgres, not by application discipline.
  constraint tenancies_id_property_uq unique (id, property_id)
);

create index if not exists tenancies_property_idx on public.tenancies (property_id, starts_on desc);

-- DELIBERATELY NO "one active tenancy per property" constraint. A room-by-room
-- HMO has several simultaneous tenancies at one property, and that is the exact
-- shape this architecture exists to support.

drop trigger if exists tenancies_set_updated_at on public.tenancies;
create trigger tenancies_set_updated_at
  before update on public.tenancies
  for each row execute function public.set_updated_at();

-- ════════════════════════════════════════════════════════════════════════════
-- 5. Property occupancies — THE COLLABORATION SPINE
-- ════════════════════════════════════════════════════════════════════════════
-- One row = "this user occupied this physical property during this period".
--
-- property_id is NOT NULL and is the access boundary. tenancy_id is NULLABLE
-- lineage, because: a permitted occupant may not be named on any agreement;
-- onboarding can precede the agreement; and a fixed-term -> periodic transition
-- must not destroy occupancy identity.
--
-- status: later evidence access must remain available to FORMER occupants — a
-- move-in record exists to be produced at move-out or in a dispute months later.
-- So no policy here may assume status = 'active' is the universal read predicate.
create table if not exists public.property_occupancies (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete restrict,

  -- Lineage only. NEVER an access input.
  tenancy_id uuid,

  occupancy_role text not null default 'TENANT'
    check (occupancy_role in ('TENANT', 'PERMITTED_OCCUPANT')),

  status text not null default 'PENDING'
    check (status in ('PENDING', 'ACTIVE', 'ENDED', 'REVOKED')),

  -- Phase 1 setup authority (see docs §17). Scoped and explicit: it governs
  -- room configuration, tenancy records and invitations at THIS property. It is
  -- not a landlord/admin role and must not grow into the future member system.
  can_manage boolean not null default false,

  starts_on date not null,
  ends_on date,

  -- HOW this relationship came to exist. Provenance metadata, recorded rather
  -- than inferred later.
  --
  -- SERVER-CONTROLLED: the browser never chooses this. createProperty writes
  -- SELF_CREATED; acceptPropertyInvitation writes INVITATION; neither reads a
  -- client field. It is NEVER an access predicate — nothing may branch on it to
  -- decide what someone can read.
  --
  -- Vocabulary is deliberately two values: there is no LANDLORD_CONFIRMED,
  -- ADMIN_CREATED or MIGRATED because no code path creates those today.
  occupancy_source text not null
    check (occupancy_source in ('SELF_CREATED', 'INVITATION')),
  created_by uuid references auth.users(id) on delete set null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint occupancy_date_order check (ends_on is null or ends_on >= starts_on),
  -- Same-property tenancy, enforced declaratively. MATCH SIMPLE means a NULL
  -- tenancy_id satisfies this without a special case, which is what we want.
  --
  -- ON DELETE NO ACTION, deliberately, and NOT set null: on a COMPOSITE foreign
  -- key, ON DELETE SET NULL nulls EVERY column in the key — including
  -- property_id, which is NOT NULL — so a tenancy delete would abort with a
  -- confusing not-null violation. (Postgres 15 can null a named subset, but
  -- relying on that ties the schema to a server version for no benefit.)
  --
  -- NO ACTION rather than RESTRICT is load-bearing: RESTRICT checks immediately,
  -- so deleting a PROPERTY — which cascades to both tenancies and occupancies —
  -- would abort depending on which cascade Postgres ran first. NO ACTION defers
  -- the check to the end of the statement, by which point the occupancy rows are
  -- gone too and the constraint is satisfied. A property delete therefore works;
  -- a bare tenancy delete still fails, which is the intent (a tenancy carrying
  -- occupants is lineage later evidence will cite, and must not silently vanish).
  constraint occupancy_tenancy_same_property
    foreign key (tenancy_id, property_id)
    references public.tenancies (id, property_id) on delete no action,
  -- Composite-FK parent for room assignments.
  constraint occupancies_id_property_uq unique (id, property_id)
);

create index if not exists property_occupancies_property_idx
  on public.property_occupancies (property_id);
create index if not exists property_occupancies_user_idx
  on public.property_occupancies (user_id);
create index if not exists property_occupancies_tenancy_idx
  on public.property_occupancies (tenancy_id) where tenancy_id is not null;

-- At most ONE live (open-ended, not-yet-departed) occupancy per person per
-- property. A returning occupant gets a SECOND row once the first is closed —
-- two distinct occupancy identities, which is what keeps their two evidence
-- periods separable.
create unique index if not exists property_occupancies_one_live
  on public.property_occupancies (property_id, user_id)
  where ends_on is null and status in ('PENDING', 'ACTIVE');

drop trigger if exists property_occupancies_set_updated_at on public.property_occupancies;
create trigger property_occupancies_set_updated_at
  before update on public.property_occupancies
  for each row execute function public.set_updated_at();

-- ── Backdate backstop ──────────────────────────────────────────────────────
-- The tight, attack-facing rule lives on property_invitations (§7 below). This
-- is the broad sanity backstop that applies to EVERY insert path, including the
-- service role: no occupancy may reach back more than
-- PROPERTY_OCCUPANCY_MAX_BACKDATE_DAYS before the property record itself existed.
--
-- Rationale: without it, any future code path (or a mistaken support action)
-- could mint an occupancy starting years earlier and, once evidence access
-- lands, hand that user a housemate's entire history. Enforcing it in the
-- database means the guarantee does not depend on remembering to check.
create or replace function public.property_occupancy_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_property_created date;
  v_max_backdate_days constant integer := 180;
begin
  select p.created_at::date into v_property_created
  from public.properties p
  where p.id = new.property_id;

  if v_property_created is null then
    raise exception 'property % does not exist', new.property_id
      using errcode = '23503';
  end if;

  if new.starts_on < (v_property_created - v_max_backdate_days) then
    raise exception
      'occupancy starts_on % is more than % days before the property record was created (%)',
      new.starts_on, v_max_backdate_days, v_property_created
      using errcode = '23514';
  end if;

  -- Occupancy identity is immutable: re-pointing an existing row at another
  -- person or property would silently transfer whatever that occupancy owns.
  if tg_op = 'UPDATE' then
    if new.property_id is distinct from old.property_id
       or new.user_id is distinct from old.user_id
       or new.occupancy_source is distinct from old.occupancy_source then
      raise exception 'property_occupancies.property_id, user_id and occupancy_source are immutable'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists property_occupancies_guard on public.property_occupancies;
create trigger property_occupancies_guard
  before insert or update on public.property_occupancies
  for each row execute function public.property_occupancy_guard();

-- ════════════════════════════════════════════════════════════════════════════
-- 6. Property rooms + private-room assignments
-- ════════════════════════════════════════════════════════════════════════════
-- scope is NOT NULL with NO DEFAULT. An unclassified room must fail closed
-- rather than silently become SHARED — defaulting here would be a privacy bug
-- that looks like a convenience.
create table if not exists public.property_rooms (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,

  room_type text not null check (room_type in (
    'bedroom', 'living_room', 'kitchen', 'bathroom', 'wc', 'hallway', 'stairs',
    'landing', 'dining_room', 'study', 'utility', 'garage', 'garden',
    'balcony', 'storage', 'other'
  )),
  display_name text not null check (char_length(display_name) between 1 and 80),
  scope text not null check (scope in ('SHARED', 'PRIVATE')),
  sequence integer not null default 0,

  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ARCHIVED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint rooms_id_property_uq unique (id, property_id)
);

create index if not exists property_rooms_property_idx
  on public.property_rooms (property_id, sequence);

drop trigger if exists property_rooms_set_updated_at on public.property_rooms;
create trigger property_rooms_set_updated_at
  before update on public.property_rooms
  for each row execute function public.set_updated_at();

-- Which occupancy privately occupies which room, for which period.
--
-- Assignment periods matter because bedroom occupancy changes over time. Later
-- evidence will PIN the subject occupancy at INSERT and must never ask "who
-- holds this room now?" to decide access to old evidence — otherwise a room
-- changing hands would retroactively expose the previous occupant's photos.
-- The schema is shaped so that read-time traversal is unnecessary.
create table if not exists public.room_occupancy_assignments (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  room_id uuid not null,
  property_occupancy_id uuid not null,

  starts_on date not null,
  ends_on date,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint assignment_date_order check (ends_on is null or ends_on >= starts_on),

  -- Cross-property assignment is structurally impossible, not merely checked:
  -- both parents must agree on property_id.
  constraint assignment_room_same_property
    foreign key (room_id, property_id)
    references public.property_rooms (id, property_id) on delete cascade,
  constraint assignment_occupancy_same_property
    foreign key (property_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete cascade
);

create index if not exists room_occupancy_assignments_room_idx
  on public.room_occupancy_assignments (room_id);
create index if not exists room_occupancy_assignments_occupancy_idx
  on public.room_occupancy_assignments (property_occupancy_id);

-- One live assignment per private room.
create unique index if not exists room_occupancy_assignments_one_live
  on public.room_occupancy_assignments (room_id)
  where ends_on is null;

drop trigger if exists room_occupancy_assignments_set_updated_at on public.room_occupancy_assignments;
create trigger room_occupancy_assignments_set_updated_at
  before update on public.room_occupancy_assignments
  for each row execute function public.set_updated_at();

-- A SHARED room can never be handed to one person as their private room. This
-- must be a trigger: a CHECK cannot read property_rooms.
create or replace function public.room_assignment_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_scope text;
begin
  select r.scope into v_scope
  from public.property_rooms r
  where r.id = new.room_id;

  if v_scope is null then
    raise exception 'room % does not exist', new.room_id using errcode = '23503';
  end if;

  if v_scope <> 'PRIVATE' then
    raise exception 'only PRIVATE rooms may be assigned to an occupancy (room % is %)',
      new.room_id, v_scope
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists room_occupancy_assignments_guard on public.room_occupancy_assignments;
create trigger room_occupancy_assignments_guard
  before insert or update on public.room_occupancy_assignments
  for each row execute function public.room_assignment_guard();

-- A room's scope must not flip once it has been privately assigned: flipping
-- PRIVATE -> SHARED is the release-then-flip bypass that would expose a
-- bedroom to the whole household.
create or replace function public.property_room_scope_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE' and new.scope is distinct from old.scope then
    if exists (
      select 1 from public.room_occupancy_assignments a where a.room_id = old.id
    ) then
      raise exception
        'property_rooms.scope cannot change once the room has been assigned (room %)', old.id
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.property_id is distinct from old.property_id then
    raise exception 'property_rooms.property_id is immutable' using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists property_rooms_scope_guard on public.property_rooms;
create trigger property_rooms_scope_guard
  before update on public.property_rooms
  for each row execute function public.property_room_scope_guard();

-- ════════════════════════════════════════════════════════════════════════════
-- 7. Property invitations
-- ════════════════════════════════════════════════════════════════════════════
-- We invite via a token row rather than pre-creating an occupancy, because
-- property_occupancies.user_id is NOT NULL (it is the spine every later evidence
-- FK depends on) and the invitee may not have an account yet.
--
-- Token security mirrors beta_invites / admin_invites: only sha256(token+pepper)
-- is stored, so a database leak yields no working accept URLs.
--
-- BACKDATE RULE (the Prompt 0.2 blocker, resolved here):
--   proposed_starts_on is set by the INVITER and validated at INSERT against
--   three bounds. The invitee never supplies it, and acceptance copies the
--   already-validated value verbatim. So the worst an inviter can do is grant a
--   start date they were themselves entitled to — never one reaching back
--   through a housemate's history.
create table if not exists public.property_invitations (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,

  -- Who invited, as an occupancy (not a bare user id) so authority is scoped to
  -- this property and is checkable against the inviter's own period.
  invited_by_occupancy_id uuid not null,

  invited_email text not null check (
    invited_email = lower(invited_email)
    and char_length(invited_email) between 3 and 254
  ),

  token_hash text not null unique,

  occupancy_role text not null default 'TENANT'
    check (occupancy_role in ('TENANT', 'PERMITTED_OCCUPANT')),
  tenancy_id uuid,

  -- Validated at INSERT by property_invitation_guard(). Copied verbatim on accept.
  proposed_starts_on date not null,

  status text not null default 'PENDING'
    check (status in ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),

  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_occupancy_id uuid references public.property_occupancies(id) on delete set null,
  revoked_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint invitation_inviter_same_property
    foreign key (invited_by_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete cascade,
  -- RESTRICT for the same reason as property_occupancies: SET NULL on a
  -- composite key would also null property_id, which is NOT NULL.
  constraint invitation_tenancy_same_property
    foreign key (tenancy_id, property_id)
    references public.tenancies (id, property_id) on delete no action,
  constraint invitation_accepted_coherent check (
    (status = 'ACCEPTED') = (accepted_at is not null)
  )
);

create index if not exists property_invitations_property_idx
  on public.property_invitations (property_id);

-- One live invitation per email per property.
create unique index if not exists property_invitations_one_live
  on public.property_invitations (property_id, invited_email)
  where status = 'PENDING';

drop trigger if exists property_invitations_set_updated_at on public.property_invitations;
create trigger property_invitations_set_updated_at
  before update on public.property_invitations
  for each row execute function public.set_updated_at();

-- THE BACKDATE INVARIANT. Three bounds, all enforced in the database so they
-- hold even against the service role and any future code path. They are three
-- DIFFERENT KINDS of rule — see src/lib/property/invitations.ts for the full
-- reasoning, and do not treat them as interchangeable tunables:
--   (1) not before the INVITER's own occupancy started.
--       *** THE SECURITY INVARIANT. *** Not a tunable. An inviter can only grant
--       a window they themselves held.
--   (2) not more than v_backdate_max_days (30) before today.
--       *** SECURITY-RELEVANT PRODUCT POLICY. *** (1) alone is insufficient: a
--       four-year tenant could otherwise date a new housemate back four years.
--       The number is a judgement; the bound's existence is doing security work.
--   (3) not more than v_future_max_days (365) in the future.
--       *** INPUT SANITY ONLY. *** A future date grants no historical reach.
create or replace function public.property_invitation_guard()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_inviter_starts_on date;
  v_inviter_status text;
  v_backdate_max_days constant integer := 30;
  v_future_max_days constant integer := 365;
begin
  -- Validate ONLY when the invitation's terms are actually being set or changed.
  --
  -- Without this guard-on-the-guard, ordinary lifecycle updates re-run the full
  -- check: accepting an invitation (status -> 'accepted') would re-assert that
  -- the INVITER is still 'active', so an invite would stop being acceptable the
  -- moment the person who sent it moved out. Revoking would hit the same wall.
  -- The bounds exist to constrain what an inviter may PROPOSE, not to re-litigate
  -- it every time a status column moves.
  if tg_op = 'UPDATE'
     and new.proposed_starts_on is not distinct from old.proposed_starts_on
     and new.invited_by_occupancy_id is not distinct from old.invited_by_occupancy_id then
    return new;
  end if;

  select o.starts_on, o.status
    into v_inviter_starts_on, v_inviter_status
  from public.property_occupancies o
  where o.id = new.invited_by_occupancy_id;

  if v_inviter_starts_on is null then
    raise exception 'inviting occupancy % does not exist', new.invited_by_occupancy_id
      using errcode = '23503';
  end if;

  if v_inviter_status <> 'ACTIVE' then
    raise exception 'inviting occupancy % is not active (%)',
      new.invited_by_occupancy_id, v_inviter_status
      using errcode = '23514';
  end if;

  if new.proposed_starts_on < v_inviter_starts_on then
    raise exception
      'proposed_starts_on % is before the inviting occupancy start %',
      new.proposed_starts_on, v_inviter_starts_on
      using errcode = '23514';
  end if;

  if new.proposed_starts_on < (current_date - v_backdate_max_days) then
    raise exception
      'proposed_starts_on % is more than % days in the past',
      new.proposed_starts_on, v_backdate_max_days
      using errcode = '23514';
  end if;

  if new.proposed_starts_on > (current_date + v_future_max_days) then
    raise exception
      'proposed_starts_on % is more than % days in the future',
      new.proposed_starts_on, v_future_max_days
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

drop trigger if exists property_invitations_guard on public.property_invitations;
create trigger property_invitations_guard
  before insert or update on public.property_invitations
  for each row execute function public.property_invitation_guard();

-- ════════════════════════════════════════════════════════════════════════════
-- 8. RLS helpers
-- ════════════════════════════════════════════════════════════════════════════
-- SECURITY DEFINER with an empty search_path, mirroring public.is_admin() in
-- 0000. DEFINER is required, not stylistic: an INVOKER helper reading
-- property_occupancies from a policy ON property_occupancies would recurse.
--
-- Grants mirror is_admin(): revoke from public/anon, grant to authenticated and
-- service_role.

-- Read membership. Deliberately includes 'ended': a former occupant must keep
-- reading the property they lived at, because the whole point of the record is
-- to be produced after the tenancy ends. 'pending' and 'revoked' get nothing.
create or replace function public.is_property_occupant(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1
    from public.property_occupancies o
    where o.property_id = p_property_id
      and o.user_id = auth.uid()
      and o.status in ('ACTIVE', 'ENDED')
  );
$function$;

-- Phase 1 setup authority at this property. Requires an ACTIVE occupancy —
-- configuring rooms or inviting people is a present-tense action, unlike reading.
create or replace function public.can_manage_property(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1
    from public.property_occupancies o
    where o.property_id = p_property_id
      and o.user_id = auth.uid()
      and o.status = 'ACTIVE'
      and o.can_manage = true
  );
$function$;

revoke execute on function public.is_property_occupant(uuid) from public, anon;
grant execute on function public.is_property_occupant(uuid) to authenticated, service_role;

revoke execute on function public.can_manage_property(uuid) from public, anon;
grant execute on function public.can_manage_property(uuid) to authenticated, service_role;

revoke execute on function public.occupancy_period(date, date) from public, anon;
grant execute on function public.occupancy_period(date, date) to authenticated, service_role;

-- ════════════════════════════════════════════════════════════════════════════
-- 9. RLS
-- ════════════════════════════════════════════════════════════════════════════
-- Explicit on EVERY table. The repo's rls_auto_enable event trigger swallows its
-- exception, so it is a backstop and not a control.
alter table public.properties                enable row level security;
alter table public.property_address_anchors  enable row level security;
alter table public.tenancies                 enable row level security;
alter table public.property_occupancies      enable row level security;
alter table public.property_rooms            enable row level security;
alter table public.room_occupancy_assignments enable row level security;
alter table public.property_invitations      enable row level security;

-- READ-ONLY policies only. Every write in this domain goes through a server
-- action on the service role AFTER an in-code authority check — the established
-- pattern in this repo. Granting no INSERT/UPDATE/DELETE policy means PostgREST
-- refuses direct writes from a user JWT, which is the intent.

drop policy if exists "occupants read their property" on public.properties;
create policy "occupants read their property" on public.properties
  for select to authenticated
  using (public.is_property_occupant(id));

drop policy if exists "occupants read property tenancies" on public.tenancies;
create policy "occupants read property tenancies" on public.tenancies
  for select to authenticated
  using (public.is_property_occupant(property_id));

-- Housemate visibility: occupants of a property can see who else occupies it.
-- Property-scoped, NOT tenancy-scoped — this is the line that makes a
-- room-by-room HMO one household instead of three silos.
drop policy if exists "occupants read property occupancies" on public.property_occupancies;
create policy "occupants read property occupancies" on public.property_occupancies
  for select to authenticated
  using (public.is_property_occupant(property_id));

drop policy if exists "occupants read property rooms" on public.property_rooms;
create policy "occupants read property rooms" on public.property_rooms
  for select to authenticated
  using (public.is_property_occupant(property_id));

drop policy if exists "occupants read room assignments" on public.room_occupancy_assignments;
create policy "occupants read room assignments" on public.room_occupancy_assignments
  for select to authenticated
  using (public.is_property_occupant(property_id));

-- Invitations are a management surface: only a manager sees them, and the token
-- hash is never useful to a reader anyway.
drop policy if exists "managers read property invitations" on public.property_invitations;
create policy "managers read property invitations" on public.property_invitations
  for select to authenticated
  using (public.can_manage_property(property_id));

-- property_address_anchors: RLS ENABLED, ZERO POLICIES = deny-all.
-- This is deliberate and load-bearing. Do not add a policy here. Precise
-- coordinates are reachable only through the service role, via a narrow
-- server-side helper that writes an audit row.

commit;

-- ════════════════════════════════════════════════════════════════════════════
-- VERIFICATION — run AFTER apply. Expected results in comments.
-- ════════════════════════════════════════════════════════════════════════════
-- Tables (expect 7):
--   select count(*) from pg_tables where schemaname='public' and tablename in
--     ('properties','property_address_anchors','tenancies','property_occupancies',
--      'property_rooms','room_occupancy_assignments','property_invitations');
--
-- RLS enabled on all 7 (expect 7):
--   select count(*) from pg_tables where schemaname='public' and rowsecurity = true
--     and tablename in ('properties','property_address_anchors','tenancies',
--       'property_occupancies','property_rooms','room_occupancy_assignments',
--       'property_invitations');
--
-- Policies (expect 6, and ZERO on property_address_anchors):
--   select tablename, count(*) from pg_policies where schemaname='public'
--     and tablename in ('properties','property_address_anchors','tenancies',
--       'property_occupancies','property_rooms','room_occupancy_assignments',
--       'property_invitations')
--   group by tablename order by tablename;
--   -- property_address_anchors MUST NOT APPEAR in that result.
--
-- Functions (expect 7):
--   select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--   where n.nspname='public' and p.proname in ('occupancy_period',
--     'is_property_occupant','can_manage_property','property_occupancy_guard',
--     'room_assignment_guard','property_room_scope_guard','property_invitation_guard');
--
-- Row triggers (expect 11 — 6 set_updated_at + 5 guards):
--   select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid
--   join pg_namespace n on n.oid=c.relnamespace
--   where n.nspname='public' and not t.tgisinternal and c.relname in
--     ('properties','property_address_anchors','tenancies','property_occupancies',
--      'property_rooms','room_occupancy_assignments','property_invitations');
--
-- Column counts (create table if not exists is re-paste-safe but BLIND — a table
-- that landed once with a missing column is never corrected by re-pasting):
--   select table_name, count(*) from information_schema.columns
--   where table_schema='public' and table_name in
--     ('properties','property_address_anchors','tenancies','property_occupancies',
--      'property_rooms','room_occupancy_assignments','property_invitations')
--   group by table_name order by table_name;
--   -- expect: properties 14, property_address_anchors 12, tenancies 10,
--   --         property_occupancies 13, property_rooms 9,
--   --         room_occupancy_assignments 8, property_invitations 16
--
-- Back-to-back occupancies must NOT overlap (expect f):
--   select public.occupancy_period('2026-08-01','2026-08-31')
--       && public.occupancy_period('2026-09-01', null);
--
-- Same-day overlap must be TRUE (expect t):
--   select public.occupancy_period('2026-08-01','2026-08-31')
--       && public.occupancy_period('2026-08-31', null);
--
-- V1 UNTOUCHED — this migration must not have changed move_in_* or storage:
--   select count(*) from pg_policies where schemaname='storage';  -- unchanged
