-- Events ticketing — 013: who may administer the Accqui events programme.
--
-- See docs/architecture/events-staff-identity.md.
--
-- ── WHY A SECOND GRANTS TABLE ───────────────────────────────────────────────
-- PR #50 already has `ticketing.event_staff_grants` (migration 010): a PER-EVENT
-- authority for working a door — EVENT_MANAGER and SCANNER_OPERATOR. Its
-- `event_id` is NOT NULL and references an event, and its unique index is built
-- on that column, so a programme-wide authority cannot be represented in it
-- without rewriting both.
--
-- It should not be rewritten, because the two really are different powers.
-- Creating an event, setting the floor Accqui sells against and changing the
-- allocation Accqui paid for are not scoped to an event and are not implied by
-- being trusted to scan tickets at one. Two tables keep that distinction where
-- a reader will find it, and keep this migration independent of #50 — which is a
-- PARALLEL branch, not an ancestor, so a dependency on its schema would reverse
-- the merge order.
--
-- Nothing here grants anybody anything. The table is created empty, and the only
-- way to put a row in it is the owner running scripts/grant-administration.mjs.
--
-- Numbered 013 because #50 uses 010 and 011 on its branch and #54 uses 012. The
-- migrator applies files by name, so the ordering holds on either branch.
--
-- Additive. No existing table or row is altered.

begin;

-- ── Administration grants ───────────────────────────────────────────────────
create table if not exists ticketing.administration_grants (
  id          uuid primary key default gen_random_uuid(),

  -- The DURABLE member reference from the identity domain — `accqui:<uuid>`,
  -- the Rewards member id, never a provider subject. A grant must survive an
  -- identity-provider change for the same reason an order must: the person is
  -- the same person. The format is pinned here rather than left free text (as
  -- `event_staff_grants.staff_ref` is) so that a development reference such as
  -- `dev:local-operator` CANNOT be written into a real grant row.
  member_ref  text not null,

  role        text not null,

  -- Who decided. `granted_by` is free text because the first grant is made by
  -- whoever holds database access, before any grant exists to name them.
  granted_by  text not null,
  granted_at  timestamptz not null default now(),
  revoked_by  text,
  revoked_at  timestamptz,

  -- ONE role. A read-only support role is the obvious second one and is
  -- deliberately absent: this increment is individual authentication, not a
  -- permissions platform.
  --
  -- The value is also deliberately NOT one of `event_staff_grants`' values. The
  -- two vocabularies are disjoint, so a row in one table can never be mistaken
  -- for authority in the other, and neither CHECK will accept the other's roles.
  constraint administration_grant_role check (role in ('EVENTS_ADMIN')),

  constraint administration_grant_ref
    check (member_ref ~ '^accqui:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),

  -- Revocation is a timestamp, never a delete — the same rule 010 set for event
  -- grants. Who held what, and when it was taken away, is exactly the question
  -- asked after something goes wrong.
  constraint administration_grant_revocation
    check ((revoked_at is null) = (revoked_by is null))
);

-- One active grant per person per role. A revoked grant stays, and the same
-- person can be granted again afterwards.
create unique index if not exists administration_grants_active
  on ticketing.administration_grants (member_ref, role) where revoked_at is null;

-- The authorization check runs on every privileged request and filters on
-- exactly these two columns.
create index if not exists administration_grants_lookup
  on ticketing.administration_grants (member_ref) where revoked_at is null;

-- ── Grants ──────────────────────────────────────────────────────────────────
--
-- SELECT ONLY, and deliberately so.
--
-- 010 gives `ticketing_api` insert and a narrow update on `event_staff_grants`,
-- because an administrator grants door roles through the API. This table is the
-- authority that makes someone an administrator in the first place, so the
-- serving role can READ it and nothing more: a compromised API cannot write
-- itself a grant, and cannot revoke one to lock somebody out either.
--
-- Granting therefore requires database access, through
-- scripts/grant-administration.mjs. That is a deliberate, audited, out-of-band
-- act rather than a screen, and it is the whole bootstrap story.
grant select on ticketing.administration_grants to ticketing_api;
grant select on ticketing.administration_grants to ticketing_worker;

commit;
