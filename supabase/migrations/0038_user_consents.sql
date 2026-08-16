-- 0038_user_consents.sql — what a person agreed to, and when.
--
-- STATUS: WRITTEN, NOT APPLIED.
--
-- ── WHAT THIS IS ────────────────────────────────────────────────────────────
-- The account-setup screen says, in the renter's own words: "Accepting creates
-- your account and records the date and time you agreed. The Terms of Use and
-- Privacy Notice are required. Product updates are optional and can be changed
-- later." This table is where that record lives. Nothing else in the schema
-- could hold it: `profiles` is who you are, not what you agreed to, and a
-- boolean on `profiles` would answer "did they agree?" while destroying the two
-- facts that make a consent record worth keeping — WHICH VERSION, and WHEN.
--
-- ── WHY APPEND-ONLY, AND NOT A FLAG THAT FLIPS ──────────────────────────────
-- A consent record is evidence about a decision, so it obeys the same rule as
-- the evidence elsewhere in this system: it is written once and never edited.
-- Each row is one decision at one instant. "Do they currently want product
-- updates?" is answered by the most recent PRODUCT_UPDATES row, not by mutating
-- an old one — because the fact that they opted in on the 3rd and out on the
-- 9th is itself the thing a data-protection request has to be able to show.
-- Immutability is enforced by a trigger, not by convention: a legal record you
-- can quietly rewrite is not a record.
--
-- ── VERSIONS ARE PINNED IN CODE, NOT CONFIGURED HERE ────────────────────────
-- `document_version` records WHICH version of the Terms / Privacy Notice was
-- agreed. The current version is a constant in `src/lib/account/consent.ts`,
-- pinned in code for the same reason the AI model id is (0036/0037): a value
-- that changes what an agreement MEANS must not be editable without a code
-- change and a review. This table stores the version that was agreed; it does
-- not decide what "current" is.
--
-- ── WHAT THIS DELIBERATELY DOES NOT DO ──────────────────────────────────────
-- No renting-situation column, table or enum. That is a separate, undecided
-- product question (what MOVING_OUT / ALREADY_RENTING mean in an England-only,
-- Move-In-only Phase 1), and a schema decision made before the question is
-- understood is the thing this codebase repeatedly refuses to make.
--
-- No storage of the document TEXT. This records assent to a version; the text
-- of that version is a published artefact, not a per-user row.
--
-- ── V1 SAFETY ──────────────────────────────────────────────────────────────
-- Emits no `drop policy` against `storage.objects`. Touches no `move_in_*`
-- table. Alters no existing table. Additive only.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. VOCABULARY
-- ═══════════════════════════════════════════════════════════════════════════

-- The documents and permissions a person can decide about.
--
-- TERMS_OF_USE and PRIVACY_NOTICE are required to hold an account and are
-- versioned. PRODUCT_UPDATES is optional marketing permission with no versioned
-- legal document behind it — which is exactly the distinction the coherence
-- CHECK below makes structural.
create type public.consent_type as enum (
  'TERMS_OF_USE',
  'PRIVACY_NOTICE',
  'PRODUCT_UPDATES'
);

-- A single decision. GRANTED or WITHDRAWN — never a third "unset" value, because
-- the ABSENCE of a row is already "no decision recorded", and a stored "unset"
-- would be a decision claiming not to be one.
create type public.consent_decision as enum (
  'GRANTED',
  'WITHDRAWN'
);

-- How the decision came to be made. SERVER-CONTROLLED provenance — the client
-- never chooses it, the same rule `property_occupancies.occupancy_source`
-- follows. ACCOUNT_CREATION is the required-consents-at-signup case;
-- ACCOUNT_SETTINGS is a later change to the optional one.
create type public.consent_source as enum (
  'ACCOUNT_CREATION',
  'ACCOUNT_SETTINGS'
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. CONSENTS
-- ═══════════════════════════════════════════════════════════════════════════

create table public.user_consents (
  id uuid primary key default gen_random_uuid(),

  -- Whose decision. `on delete cascade`: when the account is erased, the
  -- consent records go with it — this is a record ABOUT a person, and it has no
  -- meaning or lawful basis to persist once that person is gone.
  user_id uuid not null references auth.users(id) on delete cascade,

  consent_type public.consent_type not null,

  -- The version agreed to. NULL is legal ONLY for PRODUCT_UPDATES, which has no
  -- versioned document; for the two legal documents it is required. The CHECK
  -- below makes that unrepresentable rather than merely discouraged, so a row
  -- claiming assent to "the Terms" with no idea WHICH terms cannot be written.
  document_version text,

  decision public.consent_decision not null,

  -- The server clock, always. `client_captured_at` has no place here — "the date
  -- and time you agreed" is a fact the service witnesses, not one the device
  -- reports. Matches `server_received_at` on evidence.
  decided_at timestamptz not null default now(),

  source public.consent_source not null,

  created_at timestamptz not null default now(),

  -- ── COHERENCE: A VERSION EXACTLY WHEN THERE IS A DOCUMENT ────────────────
  -- Same shape as the findings source/observation CHECK: the two directions are
  -- both enforced, so a row cannot claim a versioned agreement to marketing, nor
  -- an unversioned agreement to the Terms.
  constraint user_consents_version_coherent check (
    (consent_type in ('TERMS_OF_USE', 'PRIVACY_NOTICE') and document_version is not null)
    or
    (consent_type = 'PRODUCT_UPDATES' and document_version is null)
  ),

  -- A recorded version, when present, must say something. An empty string is a
  -- version claim that identifies nothing.
  constraint user_consents_version_nonempty check (
    document_version is null or length(btrim(document_version)) > 0
  )
);

-- The one read the app makes: "what is this person's latest decision about each
-- thing?" Ordered so the most recent decision per (user, type) is the first row
-- of its group.
create index user_consents_latest_idx
  on public.user_consents (user_id, consent_type, decided_at desc);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. IMMUTABILITY
-- ═══════════════════════════════════════════════════════════════════════════

-- A consent row is a witnessed fact. Once written it is never edited — a
-- withdrawal is a NEW row, so the history of what was agreed and unagreed
-- survives intact. Enforced with a trigger rather than left to the service,
-- because "we always go through the service" is a promise, and an immutable
-- legal record should not rest on a promise.
--
-- ── WHY THIS GUARDS UPDATE ONLY, AND NOT DELETE ─────────────────────────────
-- A BEFORE DELETE trigger fires on the `on delete cascade` from `auth.users`
-- too, so blocking DELETE here would block the account erasure this table's own
-- cascade is meant to perform — the record would outlive the person it is about,
-- which is the one outcome a consent record must never have. So DELETE is left
-- to two other guards: there is no RLS delete policy (an `authenticated` caller
-- cannot delete a row), and the write path never issues a delete (a withdrawal
-- is an insert). The only deletion that happens is the cascade, which is exactly
-- the one that must.
-- `set search_path = ''` matches the house style for every property-domain
-- function and clears the linter's mutable-search_path warning. The body
-- references no objects, so it changes nothing at runtime — it is hygiene, not
-- a fix for a real exposure (the function is SECURITY INVOKER).
create or replace function public.user_consents_no_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'user_consents rows are immutable; record a new decision instead of editing one';
end;
$$;

-- `drop … if exists` first so a re-run after a partial apply is clean: the
-- function is `create or replace` (idempotent) but a bare `create trigger`
-- errors if the trigger already exists, which is the one statement here that a
-- retry could trip over.
drop trigger if exists user_consents_no_update on public.user_consents;
create trigger user_consents_no_update
  before update on public.user_consents
  for each row execute function public.user_consents_no_update();

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. RLS
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.user_consents enable row level security;

-- A person may read their own consent history — this is their record, and a
-- data-protection request is answered from it. `auth.uid()` is the querying
-- user; no other row is visible.
create policy "user reads own consents"
  on public.user_consents for select
  to authenticated
  using (auth.uid() = user_id);

-- No INSERT/UPDATE/DELETE policy. Every write goes through a server action /
-- /v1 route on the service role after an in-code authority check, because the
-- service role bypasses RLS and a missing check is a missing boundary. The
-- write also sets `source` and `decided_at` from the server, which a client
-- policy could never guarantee.

commit;
