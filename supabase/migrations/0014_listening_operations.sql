-- 0014 — Sprint 6 "The Listening Operating System".
--
-- STATUS: pending apply. Run via the Supabase SQL editor BEFORE deploying
-- the Sprint 6 build, then register in the ledger (docs/DB_BASELINE.md).
--
-- Two additions, no new product surfaces:
--   1. Story operations columns — the founder's working memory for the
--      story queue (categorisation, private notes, the insight flag, and
--      the archive/inclusion lifecycle). read_at / replied_at already exist
--      (0013); these complete the lifecycle: read → categorised → replied →
--      included in an edition → archived.
--   2. heard_editions — the "What We Heard" framework. Founder-authored
--      aggregate prose only (never story content, never fabricated). Public
--      can read PUBLISHED editions; everything else is admin-only.

-- ── Story operations ───────────────────────────────────────────────────────
alter table public.story_submissions
  add column if not exists themes text[],
  add column if not exists founder_note text
    check (founder_note is null or char_length(founder_note) <= 4000),
  add column if not exists insight_candidate boolean not null default false,
  add column if not exists included_in_edition_id uuid,
  add column if not exists archived_at timestamptz;

-- ── What We Heard editions ──────────────────────────────────────────────────
create table if not exists public.heard_editions (
  id uuid primary key default gen_random_uuid(),
  number integer not null,
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'draft' check (status in ('draft', 'published')),
  -- The five sections of the framework. Nullable so a draft can be built up
  -- section by section; the publish action enforces what must be present.
  what_renters_told_us text,
  what_surprised_us text,
  recurring_themes text,
  what_changed_thinking text,
  what_next text,
  -- Honest provenance: how many stories informed this edition (founder-set).
  story_count integer,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One edition per number.
create unique index if not exists heard_editions_number
  on public.heard_editions (number);

alter table public.heard_editions enable row level security;

-- Public reads PUBLISHED editions only — drafts never leak.
drop policy if exists "public reads published editions" on public.heard_editions;
create policy "public reads published editions" on public.heard_editions
  for select to anon, authenticated
  using (status = 'published');

-- Admins manage everything (drafts, publish, edits).
drop policy if exists "admins manage editions" on public.heard_editions;
create policy "admins manage editions" on public.heard_editions
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop trigger if exists heard_editions_set_updated_at on public.heard_editions;
create trigger heard_editions_set_updated_at
  before update on public.heard_editions
  for each row execute function public.set_updated_at();

-- Link a story to the edition it features in (nullable; SET NULL on edition
-- delete so a deleted draft never orphans a story's lifecycle).
do $$ begin
  alter table public.story_submissions
    add constraint story_included_edition_fk
    foreign key (included_in_edition_id)
    references public.heard_editions(id) on delete set null;
exception when duplicate_object then null; end $$;
