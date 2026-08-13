-- 0028 — Reconcile live 0027 with the final repository 0027.
--
-- STATUS: pending apply. Run via the Supabase SQL editor (or MCP apply_migration),
-- then register in the ledger (see docs/DB_BASELINE.md).
--
-- ── WHY THIS EXISTS ────────────────────────────────────────────────────────
-- 0027 was applied manually, and the live result is a SPLIT-BRAIN schema:
--
--   TABLES   are the pre-Prompt-1.1 version  (lowercase vocabularies,
--            `created_via`, no `archived_at`)
--   FUNCTIONS are the final Prompt-1.1 version (UPPERCASE vocabularies,
--            references `new.occupancy_source`)
--
-- CAUSE: 0027 uses `create table if not exists` but `create or replace function`.
-- Running the file twice — once before the Prompt 1.1 edits and once after —
-- leaves the tables at the FIRST version (the create is a no-op) while every
-- function is REPLACED by the second. This is exactly the "re-paste is safe but
-- BLIND" hazard 0027's own header warns about; it has now actually happened.
--
-- ── WHY IT IS URGENT ───────────────────────────────────────────────────────
-- The live property domain is currently NON-FUNCTIONAL, not merely inconsistent:
--
--   1. `is_property_occupant()` tests status in ('ACTIVE','ENDED'), but the table
--      CHECK only permits ('pending','active','ended','revoked'). No row can ever
--      satisfy it, so ALL SIX SELECT policies return zero rows for everyone.
--   2. `property_occupancy_guard()` reads `new.occupancy_source`, a field the
--      table does not have. Every INSERT/UPDATE on property_occupancies raises
--      42703 (record "new" has no field "occupancy_source").
--   3. `property_invitation_guard()` requires inviter status 'ACTIVE', which the
--      table cannot store. Every invitation insert fails.
--
-- ── SAFETY ─────────────────────────────────────────────────────────────────
-- All seven tables were verified EMPTY (0 rows) before this was written, so the
-- value migrations below are no-ops today. They are written to handle rows
-- anyway, so this file stays correct if data lands before it is applied.
--
-- This file is also a NO-OP against a database built from the final 0027 (e.g. a
-- fresh environment): every step is guarded on the drifted state. Applying it
-- twice is safe.
--
-- It does NOT touch storage.*, move_in_* (frozen V1), or any table outside the
-- 0027 set. It creates no new tables.

begin;

-- ── 1. properties ──────────────────────────────────────────────────────────
-- Add archived_at, uppercase status, add the coherence constraint.
alter table public.properties
  add column if not exists archived_at timestamptz;

alter table public.properties
  drop constraint if exists properties_status_check;

update public.properties set status = upper(status)
  where status <> upper(status);

alter table public.properties
  alter column status set default 'ACTIVE';

alter table public.properties
  add constraint properties_status_check
  check (status in ('ACTIVE', 'ARCHIVED'));

alter table public.properties
  drop constraint if exists properties_archived_coherent;
alter table public.properties
  add constraint properties_archived_coherent
  check ((status = 'ARCHIVED') = (archived_at is not null));

-- ── 2. property_occupancies ────────────────────────────────────────────────
-- Rename created_via -> occupancy_source, re-value it, drop the default, and
-- uppercase status + occupancy_role.
--
-- The rename is guarded rather than idempotent-by-syntax: ALTER ... RENAME has
-- no IF EXISTS, and this must be a no-op on a database already built from the
-- final 0027.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'property_occupancies'
      and column_name = 'created_via'
  ) then
    alter table public.property_occupancies
      rename column created_via to occupancy_source;
  end if;
end $$;

alter table public.property_occupancies
  drop constraint if exists property_occupancies_created_via_check;
alter table public.property_occupancies
  drop constraint if exists property_occupancies_occupancy_source_check;

-- 'self' -> 'SELF_CREATED', 'invitation' -> 'INVITATION'.
update public.property_occupancies
set occupancy_source = case lower(occupancy_source)
      when 'self'       then 'SELF_CREATED'
      when 'invitation' then 'INVITATION'
      else upper(occupancy_source)
    end
where occupancy_source <> case lower(occupancy_source)
      when 'self'       then 'SELF_CREATED'
      when 'invitation' then 'INVITATION'
      else upper(occupancy_source)
    end;

-- NO DEFAULT, deliberately: the server must always state provenance explicitly,
-- so a future insert that forgets it fails loudly instead of silently claiming
-- SELF_CREATED.
alter table public.property_occupancies
  alter column occupancy_source drop default;

alter table public.property_occupancies
  add constraint property_occupancies_occupancy_source_check
  check (occupancy_source in ('SELF_CREATED', 'INVITATION'));

alter table public.property_occupancies
  drop constraint if exists property_occupancies_status_check;
update public.property_occupancies set status = upper(status)
  where status <> upper(status);
alter table public.property_occupancies
  alter column status set default 'PENDING';
alter table public.property_occupancies
  add constraint property_occupancies_status_check
  check (status in ('PENDING', 'ACTIVE', 'ENDED', 'REVOKED'));

alter table public.property_occupancies
  drop constraint if exists property_occupancies_occupancy_role_check;
update public.property_occupancies set occupancy_role = upper(occupancy_role)
  where occupancy_role <> upper(occupancy_role);
alter table public.property_occupancies
  alter column occupancy_role set default 'TENANT';
alter table public.property_occupancies
  add constraint property_occupancies_occupancy_role_check
  check (occupancy_role in ('TENANT', 'PERMITTED_OCCUPANT'));

-- ── 3. property_invitations ────────────────────────────────────────────────
alter table public.property_invitations
  drop constraint if exists property_invitations_status_check;
alter table public.property_invitations
  drop constraint if exists invitation_accepted_coherent;

update public.property_invitations set status = upper(status)
  where status <> upper(status);
alter table public.property_invitations
  alter column status set default 'PENDING';
alter table public.property_invitations
  add constraint property_invitations_status_check
  check (status in ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'));
alter table public.property_invitations
  add constraint invitation_accepted_coherent
  check ((status = 'ACCEPTED') = (accepted_at is not null));

alter table public.property_invitations
  drop constraint if exists property_invitations_occupancy_role_check;
update public.property_invitations set occupancy_role = upper(occupancy_role)
  where occupancy_role <> upper(occupancy_role);
alter table public.property_invitations
  alter column occupancy_role set default 'TENANT';
alter table public.property_invitations
  add constraint property_invitations_occupancy_role_check
  check (occupancy_role in ('TENANT', 'PERMITTED_OCCUPANT'));

-- The partial unique index encodes the lowercase literal in its predicate, so it
-- must be rebuilt or "one live invite per email" silently stops being enforced.
drop index if exists public.property_invitations_one_live;
create unique index if not exists property_invitations_one_live
  on public.property_invitations (property_id, invited_email)
  where status = 'PENDING';

-- ── 4. property_rooms ──────────────────────────────────────────────────────
-- scope is ALREADY uppercase ('SHARED','PRIVATE') and room_type stays lowercase
-- (descriptive taxonomy). Only status changes.
alter table public.property_rooms
  drop constraint if exists property_rooms_status_check;
update public.property_rooms set status = upper(status)
  where status <> upper(status);
alter table public.property_rooms
  alter column status set default 'ACTIVE';
alter table public.property_rooms
  add constraint property_rooms_status_check
  check (status in ('ACTIVE', 'ARCHIVED'));

-- ── 5. tenancies ───────────────────────────────────────────────────────────
-- tenancy_type stays lowercase (descriptive taxonomy). Only status changes.
alter table public.tenancies
  drop constraint if exists tenancies_status_check;
update public.tenancies set status = upper(status)
  where status <> upper(status);
alter table public.tenancies
  alter column status set default 'DRAFT';
alter table public.tenancies
  add constraint tenancies_status_check
  check (status in ('DRAFT', 'ACTIVE', 'ENDED', 'CANCELLED'));

-- ── 6. property_address_anchors ────────────────────────────────────────────
-- coordinate_quality gates the future proximity decision, so it is uppercase.
-- anchor_quality_coherent embeds the literal and must be rebuilt with it.
alter table public.property_address_anchors
  drop constraint if exists property_address_anchors_coordinate_quality_check;
alter table public.property_address_anchors
  drop constraint if exists anchor_quality_coherent;

update public.property_address_anchors set coordinate_quality = upper(coordinate_quality)
  where coordinate_quality <> upper(coordinate_quality);
alter table public.property_address_anchors
  alter column coordinate_quality set default 'NONE';
alter table public.property_address_anchors
  add constraint property_address_anchors_coordinate_quality_check
  check (coordinate_quality in ('ROOFTOP', 'APPROXIMATE', 'POSTCODE_CENTROID', 'NONE'));
alter table public.property_address_anchors
  add constraint anchor_quality_coherent
  check ((coordinate_quality = 'NONE') = (latitude is null));

-- ── 7. Occupancy partial unique index ──────────────────────────────────────
-- Its predicate embeds the lowercase status literals, so "one live occupancy per
-- person per property" is currently unenforceable against uppercase rows.
drop index if exists public.property_occupancies_one_live;
create unique index if not exists property_occupancies_one_live
  on public.property_occupancies (property_id, user_id)
  where ends_on is null and status in ('PENDING', 'ACTIVE');

commit;

-- ════════════════════════════════════════════════════════════════════════════
-- VERIFICATION — run AFTER apply. Every query should return zero rows.
-- ════════════════════════════════════════════════════════════════════════════
-- A. No lowercase vocabulary left in any behaviour-gating CHECK (expect 0 rows):
--   select rel.relname, con.conname, pg_get_constraintdef(con.oid)
--   from pg_constraint con
--   join pg_class rel on rel.oid = con.conrelid
--   join pg_namespace n on n.oid = rel.relnamespace and n.nspname='public'
--   where rel.relname in ('properties','property_address_anchors','tenancies',
--     'property_occupancies','property_rooms','property_invitations')
--     and con.contype='c'
--     and con.conname ~ '(status|occupancy_role|occupancy_source|coordinate_quality|coherent)'
--     and pg_get_constraintdef(con.oid) ~ '''(active|archived|pending|ended|revoked|draft|cancelled|accepted|expired|tenant|permitted_occupant|self|invitation|rooftop|approximate|postcode_centroid|none)''';
--
-- B. occupancy_source exists, is NOT NULL, and has NO default (expect 1 row,
--    default_expr null):
--   select column_name, is_nullable, column_default
--   from information_schema.columns
--   where table_schema='public' and table_name='property_occupancies'
--     and column_name='occupancy_source';
--
-- C. created_via is gone (expect 0 rows):
--   select 1 from information_schema.columns
--   where table_schema='public' and table_name='property_occupancies'
--     and column_name='created_via';
--
-- D. properties has archived_at and the coherence constraint (expect 1 and 1):
--   select count(*) from information_schema.columns
--   where table_schema='public' and table_name='properties' and column_name='archived_at';
--   select count(*) from pg_constraint where conname='properties_archived_coherent';
--
-- E. properties column count is now 14:
--   select count(*) from information_schema.columns
--   where table_schema='public' and table_name='properties';
--
-- F. The functions can now actually match rows — this is the real proof the
--    split-brain is closed. Insert a throwaway occupancy in a transaction and
--    roll it back, or simply confirm the CHECK now permits what the helper tests:
--   select pg_get_constraintdef(oid) from pg_constraint
--   where conname='property_occupancies_status_check';
--   -- must contain 'ACTIVE' and 'ENDED', matching is_property_occupant().
--
-- G. Then run scripts/verify-0027-rls.sql end-to-end. It should now reach
--    'ALL 0027 CHECKS PASSED'; before this migration it fails at section C.
