-- ────────────────────────────────────────────────────────────────────────────
-- 0021 · restart_london_campaign
--
-- STATUS: pending apply. Run BEFORE deploying the Restart London invite build,
-- then register in the ledger (docs/DB_BASELINE.md).
--
-- Two tables for the one-off Restart London internship invite campaign:
--
--   restart_london_recipients — one row per imported recipient (deduped on
--   lower(email)). Holds the parsed CSV truth (name, role, source status),
--   the email-hygiene flags (valid / corrected), a per-recipient unsubscribe
--   token, and the per-recipient send lifecycle (pending → queued → sent /
--   failed / skipped). Suppressed recipients are never sent.
--
--   email_suppressions — the do-not-contact list, keyed on lower(email).
--   A recipient whose email lands here is excluded from every send. Writes
--   happen via service-role server code (unsubscribe handler, manual ops).
--
-- Security posture: RLS on, admin-only read/write policies. All writes in
-- production flow through service-role server code (the service-role client
-- bypasses RLS); there is deliberately NO anon / public insert policy.
-- ────────────────────────────────────────────────────────────────────────────

-- ── Recipients ──────────────────────────────────────────────────────────────
create table if not exists public.restart_london_recipients (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  full_name text,
  first_name text,
  internship_role text,
  source_status text,
  email_valid boolean not null default true,
  email_corrected boolean not null default false,
  suppressed boolean not null default false,
  unsubscribe_token text not null,
  send_status text not null default 'pending'
    check (send_status in ('pending', 'queued', 'sent', 'failed', 'skipped')),
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per email (case-insensitive), and one row per unsubscribe token.
create unique index if not exists restart_london_recipients_email_lower
  on public.restart_london_recipients (lower(email));
create unique index if not exists restart_london_recipients_unsubscribe_token
  on public.restart_london_recipients (unsubscribe_token);

-- Eligibility lookups: pending + valid + not suppressed.
create index if not exists restart_london_recipients_eligibility
  on public.restart_london_recipients (send_status, email_valid, suppressed);

alter table public.restart_london_recipients enable row level security;

-- Admins manage everything (import, send lifecycle, suppression edits).
-- Production writes go through the service-role client, which bypasses RLS;
-- this policy backs the admin UI reads and any authenticated-admin writes.
drop policy if exists "admins manage restart london recipients" on public.restart_london_recipients;
create policy "admins manage restart london recipients" on public.restart_london_recipients
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop trigger if exists restart_london_recipients_set_updated_at on public.restart_london_recipients;
create trigger restart_london_recipients_set_updated_at
  before update on public.restart_london_recipients
  for each row execute function public.set_updated_at();

-- ── Suppressions ────────────────────────────────────────────────────────────
create table if not exists public.email_suppressions (
  email text primary key,
  reason text not null,
  source text,
  created_at timestamptz not null default now()
);

alter table public.email_suppressions enable row level security;

-- Admins manage the do-not-contact list. Unsubscribe writes flow through the
-- service-role client (bypasses RLS); deliberately NO anon / public policy.
drop policy if exists "admins manage email suppressions" on public.email_suppressions;
create policy "admins manage email suppressions" on public.email_suppressions
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
