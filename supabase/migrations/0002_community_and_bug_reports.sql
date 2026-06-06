-- =====================================================================
-- Phase 2 tables: Community hub + Beta bug reports.
-- Run this in the Supabase SQL editor (the MCP was unavailable when the
-- app was built). Project: Accqui_hiring (kslhjgbvivxtgbeikpsr).
-- Safe to run once. After running, regenerate TypeScript types.
-- =====================================================================

-- ---------- Enums ----------
do $$ begin
  create type public.community_post_kind as enum ('announcement', 'discussion');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.bug_severity as enum ('low', 'medium', 'high', 'critical');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.bug_status as enum ('new', 'triaged', 'in_progress', 'fixed', 'wont_fix');
exception when duplicate_object then null; end $$;

-- ---------- Community posts (announcements + discussions) ----------
create table if not exists public.community_posts (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid references auth.users(id) on delete set null,
  kind        public.community_post_kind not null default 'discussion',
  title       text not null,
  body        text,
  pinned      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists community_posts_created_idx on public.community_posts (pinned desc, created_at desc);

-- ---------- Community comments ----------
create table if not exists public.community_comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.community_posts(id) on delete cascade,
  author_id   uuid references auth.users(id) on delete set null,
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists community_comments_post_idx on public.community_comments (post_id, created_at);

-- ---------- Community events ----------
create table if not exists public.community_events (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  description text,
  starts_at   timestamptz,
  location    text,
  url         text,
  created_at  timestamptz not null default now()
);
create index if not exists community_events_starts_idx on public.community_events (starts_at);

-- ---------- Bug reports (beta) ----------
create table if not exists public.bug_reports (
  id           uuid primary key default gen_random_uuid(),
  reporter_id  uuid references auth.users(id) on delete set null,
  email        text,
  title        text not null,
  description  text,
  severity     public.bug_severity not null default 'medium',
  status       public.bug_status not null default 'new',
  url          text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists bug_reports_status_idx on public.bug_reports (status, created_at desc);

-- ---------- updated_at triggers (reuse existing function) ----------
drop trigger if exists community_posts_set_updated_at on public.community_posts;
create trigger community_posts_set_updated_at before update on public.community_posts
  for each row execute function public.set_updated_at();
drop trigger if exists bug_reports_set_updated_at on public.bug_reports;
create trigger bug_reports_set_updated_at before update on public.bug_reports
  for each row execute function public.set_updated_at();

-- ---------- RLS ----------
alter table public.community_posts    enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_events   enable row level security;
alter table public.bug_reports        enable row level security;

-- Community is for signed-in members. Reads: any authenticated user.
create policy "auth read community posts"    on public.community_posts    for select to authenticated using (true);
create policy "auth read community comments" on public.community_comments for select to authenticated using (true);
create policy "auth read community events"   on public.community_events   for select to authenticated using (true);

-- Members can start discussions + comment as themselves. Announcements,
-- pinning, events and post moderation are done by admins via service-role
-- server actions (which bypass RLS), so no extra write policies needed here.
create policy "members create discussions" on public.community_posts for insert to authenticated
  with check (author_id = auth.uid() and kind = 'discussion' and char_length(title) between 1 and 200);
create policy "members create comments" on public.community_comments for insert to authenticated
  with check (author_id = auth.uid() and char_length(body) between 1 and 4000);

-- Bug reports: anyone (beta testers may be anon) can file; admins + the
-- reporter can read. Status changes happen via admin server actions.
create policy "anyone files a bug" on public.bug_reports for insert to anon, authenticated
  with check (char_length(title) between 1 and 200);
create policy "admins read bugs" on public.bug_reports for select to authenticated using (public.is_admin());
create policy "reporter reads own bugs" on public.bug_reports for select to authenticated using (reporter_id = auth.uid());
