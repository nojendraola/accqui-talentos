-- Admin invites — super_admin can invite people to become admins.
--
-- Flow:
--   1. super_admin creates a row here via createAdminInviteAction.
--   2. We email the invitee a link to /accept-invite/<token>.
--   3. Invitee signs up via /auth/signup (or signs in if they exist) and
--      lands on the accept page; acceptAdminInviteAction promotes their
--      profiles.role to 'admin' and stamps accepted_at.
--
-- Token storage: we never store the plaintext token, only sha256(token).
-- That way a DB compromise can't yield valid accept URLs. The plaintext
-- token lives only in the URL the invitee receives.
--
-- Idempotent — safe to re-run.

create table if not exists public.admin_invites (
  id            uuid        primary key default gen_random_uuid(),
  email         text        not null,
  -- Role granted on acceptance. Constrained to 'admin' for now; super_admin
  -- must be granted manually via SQL to keep the top tier tight.
  role          text        not null default 'admin' check (role in ('admin')),
  invited_by    uuid        references auth.users(id) on delete set null,
  token_hash    text        not null,
  expires_at    timestamptz not null default (now() + interval '7 days'),
  accepted_at   timestamptz,
  accepted_by   uuid        references auth.users(id) on delete set null,
  revoked_at    timestamptz,
  revoked_by    uuid        references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  -- Only ONE pending (un-accepted, un-revoked, un-expired) invite per email.
  -- Multiple historical rows are fine — uniqueness applies only to active ones.
  constraint admin_invites_email_lowered check (email = lower(email))
);

-- Composite unique partial: at most one pending row per email.
create unique index if not exists admin_invites_one_pending_per_email
  on public.admin_invites (email)
  where accepted_at is null and revoked_at is null;

create index if not exists admin_invites_token_hash_idx
  on public.admin_invites (token_hash);
create index if not exists admin_invites_email_idx
  on public.admin_invites (email);
create index if not exists admin_invites_expires_at_idx
  on public.admin_invites (expires_at);

comment on table public.admin_invites is
  'Pending + historical admin invitations. token_hash = sha256(token); plaintext token never persisted.';

-- ─── RLS ──────────────────────────────────────────────────────────────────
alter table public.admin_invites enable row level security;

drop policy if exists "Admins can read invites" on public.admin_invites;
drop policy if exists "Super-admins can manage invites" on public.admin_invites;

-- Any admin or super_admin can SELECT (so /admin/team shows the list).
create policy "Admins can read invites"
  on public.admin_invites
  for select
  to authenticated
  using (public.is_admin());

-- Only super_admin can INSERT / UPDATE / DELETE (creating / revoking / accepting via service-role still bypasses RLS).
create policy "Super-admins can manage invites"
  on public.admin_invites
  for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'super_admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'super_admin'
    )
  );
