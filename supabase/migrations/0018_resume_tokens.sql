-- ────────────────────────────────────────────────────────────────────────────
-- 0018 · resume_tokens
--
-- Capability links for the "continue your application" follow-up email. When an
-- admin sends a follow-up, the server mints a random token, stores only its
-- SHA-256 HASH here, and emails a one-click link
--   https://accqui.com/join/apply/resume?token=<plaintext>
-- The link lets the applicant resume THEIR OWN draft without a password.
--
-- Security posture:
--   - The plaintext token lives only in the email; the DB stores the hash, so a
--     DB read never yields a working link.
--   - Tokens expire (expires_at) and are scoped to a single applicant_id.
--   - No anon / applicant access to this table. Admins may read it (support);
--     all writes + token validation happen in service-role server code.
-- ────────────────────────────────────────────────────────────────────────────

create table if not exists public.resume_tokens (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.applicants(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists resume_tokens_applicant_idx on public.resume_tokens using btree (applicant_id);
create index if not exists resume_tokens_expires_idx on public.resume_tokens using btree (expires_at);

alter table public.resume_tokens enable row level security;

-- Admins may read (operational/support visibility). There is deliberately NO
-- anon / applicant policy: applicants never query this table — the resume route
-- validates the token with the service-role client, which bypasses RLS.
drop policy if exists "admins read resume tokens" on public.resume_tokens;
create policy "admins read resume tokens" on public.resume_tokens
  for select to authenticated using (public.is_admin());
