-- 0011 — Sprint 3 "Three Doors": standalone story submissions + waitlist city
--
-- STATUS: pending apply. Run via the Supabase SQL editor (or supabase db
-- push) BEFORE deploying the Sprint 3 build — /story writes fail until the
-- table exists. Per docs/DB_BASELINE.md doctrine: after applying, register
-- this migration in the ledger so the repo and prod histories stay aligned.
--
-- Design notes:
--  - story_submissions deliberately has NO foreign key to applicants. The
--    firewall is the point: research collected as research, never joined
--    back to recruitment data (purpose limitation).
--  - Anonymous-first: email is nullable and only present when the
--    participant asked for the insights report.
--  - consent_research must be true to insert — enforced here, not just in
--    the app, because the UUID-less anon INSERT is the public surface.

create table if not exists public.story_submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ever_rented text,
  city text,
  story text not null,
  issues text[],
  challenged text,
  wished_existed text,
  consent_research boolean not null default false,
  consent_publish boolean not null default false,
  email text,
  wants_updates boolean not null default false,
  source text,
  honeypot_tripped boolean not null default false,
  constraint story_length check (char_length(story) between 1 and 8000),
  constraint challenged_length check (challenged is null or char_length(challenged) <= 4000),
  constraint wished_length check (wished_existed is null or char_length(wished_existed) <= 4000),
  constraint city_length check (city is null or char_length(city) <= 120),
  constraint email_lower check (email is null or email = lower(email))
);

alter table public.story_submissions enable row level security;

-- Public can submit (the whole point) — but only consented, capped rows.
drop policy if exists "anyone can submit a story" on public.story_submissions;
create policy "anyone can submit a story" on public.story_submissions
  for insert to anon, authenticated
  with check (consent_research = true);

-- Reading is admin-only. No update/delete policies — corrections go
-- through the service role deliberately.
drop policy if exists "admins read stories" on public.story_submissions;
create policy "admins read stories" on public.story_submissions
  for select to authenticated
  using (public.is_admin());

-- Waitlist: optional city powers the Leeds-first cohort.
alter table public.waitlist add column if not exists city text;
