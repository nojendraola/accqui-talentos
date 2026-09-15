-- Partner invitation acceptance state for the Rewards web portal.
--
-- This migration is intentionally unapplied. It creates a service-role-only
-- credential record and transaction helpers. Opening a link performs no write.
-- The Rewards API remains the authority for the Cloud SQL staff membership.

begin;

alter table public.rewards_partner_access
  add constraint rewards_partner_access_exact_assignment_unique
  unique (id, user_id, partner_id, role);

create table public.rewards_partner_invitations (
  id uuid primary key default gen_random_uuid(),
  access_id uuid not null,
  user_id uuid not null,
  partner_id uuid not null,
  role text not null check (role in ('owner', 'manager', 'staff', 'readonly')),
  token_hash text not null unique check (
    token_hash = lower(token_hash)
    and token_hash ~ '^[0-9a-f]{64}$'
  ),
  status text not null default 'pending'
    check (status in ('pending', 'activating', 'active', 'failed', 'revoked')),
  authorised_by uuid not null,
  expires_at timestamptz not null,
  claim_id uuid,
  claim_expires_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count between 0 and 100),
  last_error_code text check (
    last_error_code is null
    or (
      length(last_error_code) between 1 and 80
      and last_error_code ~ '^[a-z0-9_]+$'
    )
  ),
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rewards_partner_invitations_access_unique unique (access_id),
  constraint rewards_partner_invitations_exact_assignment_fk
    foreign key (access_id, user_id, partner_id, role)
    references public.rewards_partner_access (id, user_id, partner_id, role)
    on delete cascade,
  constraint rewards_partner_invitations_expiry_after_creation
    check (expires_at > created_at),
  constraint rewards_partner_invitations_claim_coherent check (
    (status = 'activating' and claim_id is not null and claim_expires_at is not null)
    or
    (status <> 'activating' and claim_id is null and claim_expires_at is null)
  ),
  constraint rewards_partner_invitations_completion_coherent check (
    (status = 'active' and accepted_at is not null and revoked_at is null)
    or
    (status = 'revoked' and revoked_at is not null)
    or
    (status in ('pending', 'activating', 'failed')
      and accepted_at is null and revoked_at is null)
  )
);

create index rewards_partner_invitations_user_status_idx
  on public.rewards_partner_invitations (user_id, status, expires_at desc);

create index rewards_partner_invitations_partner_status_idx
  on public.rewards_partner_invitations (partner_id, status, created_at desc);

create index rewards_partner_invitations_authoriser_created_idx
  on public.rewards_partner_invitations (authorised_by, created_at desc);

create trigger rewards_partner_invitations_set_updated_at
  before update on public.rewards_partner_invitations
  for each row execute function public.set_updated_at();

alter table public.rewards_partner_invitations enable row level security;

-- No browser read or write policy: even a hash is credential material. Every
-- operation goes through a session-verifying server action and service-role RPC.
revoke all on table public.rewards_partner_invitations
  from public, anon, authenticated;
grant all on table public.rewards_partner_invitations to service_role;

create or replace function public.claim_rewards_partner_invitation(
  p_token_hash text,
  p_user_id uuid,
  p_claim_id uuid
)
returns table (
  invitation_id uuid,
  partner_id uuid,
  role text,
  claim_state text
)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_invitation public.rewards_partner_invitations%rowtype;
begin
  if p_token_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  select invitation.*
    into v_invitation
    from public.rewards_partner_invitations invitation
    join public.rewards_partner_access access
      on access.id = invitation.access_id
     and access.user_id = invitation.user_id
     and access.partner_id = invitation.partner_id
     and access.role = invitation.role
   where invitation.token_hash = p_token_hash
     and invitation.user_id = p_user_id
   for update of invitation, access;

  if not found then
    return;
  end if;

  if v_invitation.status = 'active' then
    if exists (
      select 1
        from public.rewards_partner_access access
       where access.id = v_invitation.access_id
         and access.user_id = p_user_id
         and access.partner_id = v_invitation.partner_id
         and access.role = v_invitation.role
         and access.status = 'active'
    ) then
      return query select v_invitation.id, v_invitation.partner_id,
        v_invitation.role, 'active'::text;
    end if;
    return;
  end if;

  if v_invitation.status = 'revoked'
     or v_invitation.expires_at <= now()
     or v_invitation.attempt_count >= 100 then
    return;
  end if;

  if not exists (
    select 1
      from public.rewards_partner_access access
     where access.id = v_invitation.access_id
       and access.user_id = p_user_id
       and access.partner_id = v_invitation.partner_id
       and access.role = v_invitation.role
       and access.status = 'invited'
  ) then
    return;
  end if;

  if v_invitation.status = 'activating'
     and v_invitation.claim_expires_at > now() then
    return query select v_invitation.id, v_invitation.partner_id,
      v_invitation.role, 'busy'::text;
    return;
  end if;

  update public.rewards_partner_invitations
     set status = 'activating',
         claim_id = p_claim_id,
         claim_expires_at = now() + interval '2 minutes',
         attempt_count = attempt_count + 1,
         last_error_code = null
   where id = v_invitation.id;

  return query select v_invitation.id, v_invitation.partner_id,
    v_invitation.role, 'claimed'::text;
end;
$$;

create or replace function public.complete_rewards_partner_invitation(
  p_invitation_id uuid,
  p_user_id uuid,
  p_claim_id uuid
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_access_id uuid;
begin
  select invitation.access_id
    into v_access_id
    from public.rewards_partner_invitations invitation
    join public.rewards_partner_access access
      on access.id = invitation.access_id
     and access.user_id = invitation.user_id
     and access.partner_id = invitation.partner_id
     and access.role = invitation.role
   where invitation.id = p_invitation_id
     and invitation.user_id = p_user_id
     and invitation.status = 'activating'
     and invitation.claim_id = p_claim_id
     and invitation.claim_expires_at > now()
     and invitation.expires_at > now()
     and access.status = 'invited'
   for update of invitation, access;

  if not found then
    return false;
  end if;

  update public.rewards_partner_access
     set status = 'active',
         accepted_at = coalesce(accepted_at, now())
   where id = v_access_id
     and user_id = p_user_id
     and status = 'invited';
  if not found then
    return false;
  end if;

  update public.rewards_partner_invitations
     set status = 'active',
         accepted_at = now(),
         claim_id = null,
         claim_expires_at = null,
         last_error_code = null
   where id = p_invitation_id
     and user_id = p_user_id
     and status = 'activating'
     and claim_id = p_claim_id;

  if not found then
    return false;
  end if;

  -- Acceptance is not successful unless its audit evidence commits in the same
  -- transaction. No token or token hash is included in the audit record.
  insert into public.audit_logs
    (actor_id, action, entity_type, entity_id, after, context)
  select p_user_id, 'partner_invitation.accepted', 'rewards_partner_invitation',
         invitation.id,
         jsonb_build_object('status', 'active'),
         jsonb_build_object('partner_id', invitation.partner_id, 'role', invitation.role)
    from public.rewards_partner_invitations invitation
   where invitation.id = p_invitation_id;

  return true;
end;
$$;

create or replace function public.fail_rewards_partner_invitation(
  p_invitation_id uuid,
  p_user_id uuid,
  p_claim_id uuid,
  p_error_code text
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
begin
  if p_error_code !~ '^[a-z0-9_]{1,80}$' then
    return false;
  end if;

  update public.rewards_partner_invitations
     set status = 'failed',
         claim_id = null,
         claim_expires_at = null,
         last_error_code = p_error_code
   where id = p_invitation_id
     and user_id = p_user_id
     and status = 'activating'
     and claim_id = p_claim_id;
  if not found then
    return false;
  end if;

  insert into public.audit_logs
    (actor_id, action, entity_type, entity_id, after, context)
  select p_user_id, 'partner_invitation.activation_failed',
         'rewards_partner_invitation', invitation.id,
         jsonb_build_object('status', 'failed'),
         jsonb_build_object(
           'partner_id', invitation.partner_id,
           'role', invitation.role,
           'error_code', p_error_code
         )
    from public.rewards_partner_invitations invitation
   where invitation.id = p_invitation_id;

  return true;
end;
$$;

revoke execute on function public.claim_rewards_partner_invitation(text, uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.complete_rewards_partner_invitation(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.fail_rewards_partner_invitation(uuid, uuid, uuid, text)
  from public, anon, authenticated;

grant execute on function public.claim_rewards_partner_invitation(text, uuid, uuid)
  to service_role;
grant execute on function public.complete_rewards_partner_invitation(uuid, uuid, uuid)
  to service_role;
grant execute on function public.fail_rewards_partner_invitation(uuid, uuid, uuid, text)
  to service_role;

comment on table public.rewards_partner_invitations is
  'Single-use, subject-bound partner invitation credentials; service role only.';

commit;
