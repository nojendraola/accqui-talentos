-- 0040_rewards_partner_access.sql — tenant-scoped access to Rewards partners.
--
-- STATUS: APPLIED TO ACCQUI PRODUCT STAGING ON 2026-09-12.
--
-- Rewards balances, ledger entries, redemptions and settlement stay in the
-- governed Rewards service. This table stores only the web identity-to-partner
-- relationship needed to authorize a Supabase user into the partner portal.
-- No browser may create, promote, suspend or revoke a membership directly.

begin;

create table public.rewards_partner_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,

  -- Logical identifier issued by the Rewards service. There is deliberately no
  -- cross-database foreign key: the service validates the partner on every
  -- privileged request and remains the source of truth for partner state.
  partner_id uuid not null,

  role text not null check (role in ('owner', 'manager', 'staff', 'readonly')),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'suspended', 'revoked')),
  invited_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint rewards_partner_access_user_partner_unique
    unique (user_id, partner_id),
  constraint rewards_partner_access_acceptance_coherent check (
    (status = 'invited' and accepted_at is null)
    or
    (status in ('active', 'suspended', 'revoked') and accepted_at is not null)
  )
);

create index rewards_partner_access_partner_status_idx
  on public.rewards_partner_access (partner_id, status);

create index rewards_partner_access_user_status_idx
  on public.rewards_partner_access (user_id, status);

create trigger rewards_partner_access_set_updated_at
  before update on public.rewards_partner_access
  for each row execute function public.set_updated_at();

alter table public.rewards_partner_access enable row level security;

-- A partner user may discover only their own assignments. Partner data is
-- loaded through the server-side Rewards gateway after this membership check.
create policy rewards_partner_access_select_own
  on public.rewards_partner_access
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- Accqui administrators need read visibility for onboarding and support. All
-- writes still travel through a server-authorized operation using service_role.
create policy rewards_partner_access_select_admin
  on public.rewards_partner_access
  for select
  to authenticated
  using ((select public.is_admin()));

revoke all on table public.rewards_partner_access from public, anon, authenticated;
grant select on table public.rewards_partner_access to authenticated;
grant all on table public.rewards_partner_access to service_role;

comment on table public.rewards_partner_access is
  'Maps Supabase web identities to tenant-scoped Rewards partner access; no financial state.';

commit;
