-- 0035_property_findings.sql — human-documented conditions.
--
-- STATUS: WRITTEN, NOT APPLIED.
--
-- ── WHAT A FINDING IS ──────────────────────────────────────────────────────
-- A renter has chosen to write down a condition they observed during a Move-In
-- inspection. That is all it is.
--
-- It is NOT: an AI detection, a majority-vote truth, a legal conclusion, a
-- landlord admission, or an Accqui diagnosis. Everything in this migration
-- exists to keep that sentence true — most of all the authorship binding, which
-- is why `documented_by_occupancy_id` is NOT NULL and why nothing in this schema
-- can express a finding with no human author.
--
-- ── WHY THIS SHIPS BEFORE ANY AI ───────────────────────────────────────────
-- The AI layer's whole point is that a machine observation becomes a human
-- assertion only when a renter accepts it. There was nowhere for an accepted
-- observation to land. This is that destination, and it is built manual-first so
-- that documenting a condition never depends on a model having run.
--
-- ── DELIBERATELY NOT CREATED ───────────────────────────────────────────────
-- No participant-response table (AGREE/DISAGREE/…), no property_issues, no issue
-- contributions, no report-sharing booleans, no AI tables. Each is designed
-- elsewhere and none has a consumer today. A table with no first consumer is a
-- schema decision made before the question is understood.
--
-- Also NOT created: `source_ai_observation_id`. 0036 introduces the observation
-- table; adding the column now would mean either a FK to a table that does not
-- exist, or a column with nothing to point at. 0036 adds the column, the FK and
-- the widened `source` vocabulary together, when all three become true at once.
--
-- ── V1 SAFETY ──────────────────────────────────────────────────────────────
-- Emits no `drop policy` against `storage.objects`. Touches no `move_in_*`
-- table. Alters no existing table. Additive only.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. FINDINGS
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_findings (
  id uuid primary key default gen_random_uuid(),

  -- ── Lineage ──
  -- Every one of these is a COMPOSITE foreign key, so a finding whose room
  -- belongs to a different inspection, or whose participant belongs to a
  -- different occupancy, is not merely rejected by application code — it cannot
  -- be written down. All are NO ACTION: `on delete set null` against a composite
  -- key nulls EVERY column in it, which would quietly sever lineage rather than
  -- refuse the delete.
  property_id uuid not null,
  inspection_id uuid not null,
  inspection_room_id uuid not null,

  -- ── Authorship ──
  -- An OCCUPANCY, never a user id. The same person may occupy the same property
  -- in two separate periods, and "who documented this" must survive that.
  -- `inspection_participants` has no user_id at all, so this is also the only
  -- correct join back to a human.
  documented_by_occupancy_id uuid not null,
  documented_by_participant_id uuid not null,

  -- ── Privacy, pinned ──
  -- Snapshotted at insert and never recomputed. A bedroom reclassified as shared
  -- next year must not retroactively expose the finding written about it while
  -- it was private.
  room_scope_snapshot text not null
    check (room_scope_snapshot in ('SHARED','PRIVATE')),
  subject_occupancy_id uuid,

  -- ── Substance ──
  category text not null check (category in (
    'MOULD_LIKE_MARKING',
    'DAMP_OR_MOISTURE_MARKING',
    'WATER_STAIN',
    'CRACK_OR_SURFACE_DAMAGE',
    'PAINT_OR_PLASTER_DAMAGE',
    'CEILING_DAMAGE',
    'WALL_DAMAGE',
    'FLOOR_DAMAGE',
    'WINDOW_OR_DOOR_DAMAGE',
    'SEALANT_DAMAGE',
    'FIXTURE_OR_APPLIANCE_CONDITION',
    'GENERAL_CONDITION',
    'OTHER'
  )),

  -- The renter's own words. Bounded so it stays a note rather than a document,
  -- and NOT put through the AI cautious-language validator: that layer exists to
  -- stop a MODEL overclaiming, and applying it to a person's first-hand account
  -- of their own home would be the product editing the renter.
  description text not null
    check (length(btrim(description)) between 3 and 2000),

  location_description text
    check (location_description is null or length(btrim(location_description)) between 1 and 300),

  -- ── Provenance ──
  -- MANUAL only in this migration, because manual creation is the only path that
  -- exists. 0036 widens this to AI_ASSISTED when there is an observation to
  -- accept. Shipping the wider vocabulary now would let a row claim an origin
  -- that could not have produced it.
  source text not null default 'MANUAL' check (source = 'MANUAL'),

  status text not null default 'DOCUMENTED'
    check (status in ('DOCUMENTED','WITHDRAWN')),

  -- Client-supplied, server-validated. A double tap or a retried request must
  -- resolve to the same finding rather than documenting the same damp patch
  -- twice; two genuinely separate observations carry different keys.
  idempotency_key text not null
    check (length(idempotency_key) between 8 and 128),

  documented_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- SHARED has no subject; PRIVATE must name one. Mirrors
  -- `media_privacy_coherent` on property_media exactly — one rule, stated the
  -- same way in both places.
  constraint finding_privacy_coherent check (
    (room_scope_snapshot = 'SHARED' and subject_occupancy_id is null)
    or
    (room_scope_snapshot = 'PRIVATE' and subject_occupancy_id is not null)
  ),

  constraint finding_withdrawn_coherent check (
    (status = 'WITHDRAWN' and withdrawn_at is not null)
    or
    (status = 'DOCUMENTED' and withdrawn_at is null)
  ),

  -- ── Composite lineage FKs ──
  constraint findings_inspection_fk
    foreign key (inspection_id, property_id)
    references public.property_inspections (id, property_id) on delete no action,

  constraint findings_room_in_inspection_fk
    foreign key (inspection_room_id, inspection_id)
    references public.inspection_rooms (id, inspection_id) on delete no action,

  -- The privacy pin, made structural: a finding claiming a scope its own room
  -- does not have is unrepresentable.
  constraint findings_room_scope_fk
    foreign key (inspection_room_id, room_scope_snapshot)
    references public.inspection_rooms (id, room_scope) on delete no action,

  constraint findings_participant_in_inspection_fk
    foreign key (documented_by_participant_id, inspection_id)
    references public.inspection_participants (id, inspection_id) on delete no action,

  -- Ties the participant to the occupancy. Without this, a finding could name
  -- participant P and occupancy O that have nothing to do with each other.
  constraint findings_participant_occupancy_fk
    foreign key (documented_by_participant_id, documented_by_occupancy_id)
    references public.inspection_participants (id, property_occupancy_id) on delete no action,

  constraint findings_documenter_at_property_fk
    foreign key (documented_by_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action,

  constraint findings_subject_at_property_fk
    foreign key (subject_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action
);

-- ONE finding per participant + room + key. This is what makes a retried submit
-- idempotent rather than duplicative.
create unique index property_finding_idempotency_uq
  on public.property_findings (documented_by_participant_id, inspection_room_id, idempotency_key);

create index property_finding_room_idx
  on public.property_findings (inspection_room_id, status);
create index property_finding_inspection_idx
  on public.property_findings (inspection_id, status);
create index property_finding_documenter_idx
  on public.property_findings (documented_by_occupancy_id);

/**
 * What may change after a finding exists.
 *
 * Only the withdrawal transition and the substance fields. Identity and lineage
 * are frozen from the first write: a finding that could be moved to another room
 * or re-attributed to another occupancy is not a record of who said what.
 *
 * NOTE for the milestone that adds participant responses: substance
 * (category, description, location_description) must ALSO freeze once a peer has
 * responded, or agreements silently re-attach to rewritten text. That rule is
 * deliberately NOT here — there is no response table yet, and a trigger guarding
 * a table that does not exist is untestable weight. It belongs in the same
 * migration as the responses.
 */
create or replace function public.property_finding_guard()
returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      -- DOCUMENTED -> WITHDRAWN is the only legal move. Withdrawal is not
      -- deletion and it is not reversible: un-withdrawing would let a finding
      -- reappear in a report that was generated without it.
      if not (old.status = 'DOCUMENTED' and new.status = 'WITHDRAWN') then
        raise exception 'illegal finding status transition % -> %', old.status, new.status
          using errcode = '23514';
      end if;
    end if;

    if new.id is distinct from old.id
       or new.property_id is distinct from old.property_id
       or new.inspection_id is distinct from old.inspection_id
       or new.inspection_room_id is distinct from old.inspection_room_id
       or new.documented_by_occupancy_id is distinct from old.documented_by_occupancy_id
       or new.documented_by_participant_id is distinct from old.documented_by_participant_id
       or new.room_scope_snapshot is distinct from old.room_scope_snapshot
       or new.subject_occupancy_id is distinct from old.subject_occupancy_id
       or new.source is distinct from old.source
       or new.idempotency_key is distinct from old.idempotency_key
       or new.documented_at is distinct from old.documented_at then
      raise exception 'finding identity and authorship are immutable' using errcode = '23514';
    end if;

    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger property_finding_guard_trg
  before update on public.property_findings
  for each row execute function public.property_finding_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. FINDING EVIDENCE
--
-- A finding may cite media. It may also cite none — a renter can legitimately
-- document a smell, a draught, a stiff window or a missing item, and requiring a
-- photograph would make the evidence model decide what counts as a condition.
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_finding_media (
  id uuid primary key default gen_random_uuid(),

  finding_id uuid not null
    references public.property_findings (id) on delete cascade,

  -- The ORIGINAL, always. Never a thumbnail, poster, analysis image or analysis
  -- video: derivatives are presentation and processing aids, they are
  -- regenerable, and they are outside the integrity claim. Provenance points at
  -- the bytes whose SHA-256 the server computed.
  media_id uuid not null
    references public.property_media (id) on delete no action,

  created_at timestamptz not null default now(),

  constraint finding_media_unique unique (finding_id, media_id)
);

create index property_finding_media_media_idx
  on public.property_finding_media (media_id);

/**
 * The linked media must belong to the same context as the finding.
 *
 * Expressed as a trigger rather than a composite FK for a concrete reason:
 * `property_media` exposes only `PRIMARY KEY (id)` as a unique target — it has
 * no `(id, inspection_room_id)` or `(id, room_scope_snapshot)` — so the FK this
 * would otherwise be cannot be written. Adding those uniques to a live evidence
 * table purely to enable a join here would be schema churn on the most sensitive
 * table in the system, so the check lives here instead and fails closed.
 */
create or replace function public.property_finding_media_lineage_valid()
returns trigger language plpgsql set search_path to '' as $$
declare
  f record;
  m record;
begin
  select property_id, inspection_id, inspection_room_id, room_scope_snapshot, subject_occupancy_id
    into f from public.property_findings where id = new.finding_id;
  if f is null then
    raise exception 'finding % does not exist', new.finding_id using errcode = '23503';
  end if;

  select property_id, inspection_id, inspection_room_id, room_scope_snapshot,
         subject_occupancy_id, status
    into m from public.property_media where id = new.media_id;
  if m is null then
    raise exception 'media % does not exist', new.media_id using errcode = '23503';
  end if;

  if m.property_id <> f.property_id
     or m.inspection_id <> f.inspection_id
     or m.inspection_room_id <> f.inspection_room_id then
    raise exception 'finding evidence must come from the same property, inspection and room'
      using errcode = '23514';
  end if;

  -- Privacy must match too, not just location. A PRIVATE photo cannot be cited
  -- by a SHARED finding, and a private-room finding may only cite media pinned
  -- to the same subject — otherwise the finding becomes a route to someone
  -- else's bedroom evidence.
  if m.room_scope_snapshot <> f.room_scope_snapshot then
    raise exception 'finding evidence privacy scope does not match the finding'
      using errcode = '23514';
  end if;
  if f.room_scope_snapshot = 'PRIVATE'
     and m.subject_occupancy_id is distinct from f.subject_occupancy_id then
    raise exception 'private finding evidence must belong to the same subject occupancy'
      using errcode = '23514';
  end if;

  -- Only committed evidence. A PENDING_UPLOAD row has no verified bytes behind
  -- it and a QUARANTINED or PURGED one must not be cited as support.
  if m.status <> 'READY' then
    raise exception 'finding evidence must be READY, got %', m.status using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger property_finding_media_lineage_trg
  before insert on public.property_finding_media
  for each row execute function public.property_finding_media_lineage_valid();

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. RLS
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.property_findings enable row level security;
alter table public.property_finding_media enable row level security;

/**
 * V1: THE DOCUMENTER, AND NOBODY ELSE — including for SHARED rooms.
 *
 * This is deliberately narrower than the eventual product. The designed model
 * lets eligible housemates respond AGREE/DISAGREE/NOT_SURE to a shared finding,
 * which obviously requires them to read it. But that table does not exist yet,
 * and there is no live household-shared-evidence predicate anywhere in this
 * database. Inventing one inside a findings migration would create the project's
 * first shared-evidence access path as a side effect of an AI prerequisite.
 *
 * Widening this later is a one-line policy change. A finding somebody has
 * already read cannot be un-read, which is the whole reason to start closed.
 *
 * `owns_capture_session` is reused rather than restated: it is the same
 * predicate `property_media` uses, and a finding about a photograph should not
 * be reachable by anyone the photograph is not.
 */
create policy "documenter reads own findings"
  on public.property_findings for select
  to authenticated
  using (public.owns_capture_session(documented_by_occupancy_id));

/**
 * Evidence links follow the finding, and are additionally gated on the media
 * itself. Both checks, not either: the link row names a media id, and leaking
 * which evidence supports a finding is a disclosure even without the bytes.
 */
create policy "documenter reads own finding evidence"
  on public.property_finding_media for select
  to authenticated
  using (
    exists (
      select 1 from public.property_findings f
      where f.id = property_finding_media.finding_id
        and public.owns_capture_session(f.documented_by_occupancy_id)
    )
    and exists (
      select 1 from public.property_media m
      where m.id = property_finding_media.media_id
        and public.owns_capture_session(m.property_occupancy_id)
    )
  );

-- No INSERT/UPDATE/DELETE policy on either table. Every write goes through a
-- server action on the service role after an in-code authority check, because
-- the service role bypasses RLS and a missing check is a missing boundary.

commit;

-- ── VERIFICATION (run after apply; expected values in comments) ────────────
-- Counts here are deliberately NOT hand-asserted — scripts/verify-0035-rls.sql
-- parses them from the live catalog. See that file.
