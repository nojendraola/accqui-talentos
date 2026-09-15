-- Governed v1 partner invitation provisioning and revocation.
--
-- This migration remains unapplied. Browser roles receive no new write path.
-- Service-role RPCs are called only after server actions revalidate the actor.

begin;

-- The prior hardening trigger still allowed an admin to change their own role,
-- including admin -> super_admin. No end-user session may change any profile
-- role. Authorised role administration must use a separately gated server-side
-- service-role operation, for which auth.uid() is null.
create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null then
    raise exception 'not authorized to change profile role'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Do not assume migration 0023 was registered or applied. Some hosted
-- environments predate the repository's migration ledger and have the
-- self-update policy without this trigger. Recreate it explicitly so this
-- migration closes the role-escalation path on the schema it is applied to.
drop trigger if exists prevent_profile_role_escalation on public.profiles;
create trigger prevent_profile_role_escalation
  before update of role on public.profiles
  for each row execute function public.prevent_profile_role_escalation();

revoke execute on function public.prevent_profile_role_escalation()
  from public, anon, authenticated;

-- Create or safely rotate a not-yet-accepted readonly invitation. A retry uses
-- the existing assignment/invitation ID and replaces the credential hash, so a
-- plaintext token lost during a cross-system failure never needs to be stored.
create or replace function public.provision_rewards_partner_invitation(
  p_invitation_id uuid,
  p_user_id uuid,
  p_partner_id uuid,
  p_role text,
  p_token_hash text,
  p_authorised_by uuid,
  p_expires_at timestamptz
)
returns table (
  invitation_id uuid,
  access_id uuid,
  provision_state text
)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_access public.rewards_partner_access%rowtype;
  v_invitation public.rewards_partner_invitations%rowtype;
  v_state text;
begin
  if p_role <> 'readonly'
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at < now() + interval '1 hour'
     or p_expires_at > now() + interval '14 days' then
    return;
  end if;
  if not exists (
    select 1 from public.profiles profile
     where profile.id = p_authorised_by and profile.role = 'super_admin'
  ) or not exists (
    select 1 from auth.users target
     where target.id = p_user_id and target.email_confirmed_at is not null
  ) then
    return;
  end if;

  select access.* into v_access
    from public.rewards_partner_access access
   where access.user_id = p_user_id and access.partner_id = p_partner_id
   for update;

  if not found then
    insert into public.rewards_partner_access
      (id, user_id, partner_id, role, status, invited_by)
    values (gen_random_uuid(), p_user_id, p_partner_id, p_role, 'invited', p_authorised_by)
    on conflict (user_id, partner_id) do nothing
    returning * into v_access;
    if not found then
      select access.* into v_access
        from public.rewards_partner_access access
       where access.user_id = p_user_id and access.partner_id = p_partner_id
       for update;
    end if;
  end if;

  if v_access.id is null or v_access.status <> 'invited'
     or v_access.role <> p_role or v_access.accepted_at is not null then
    return;
  end if;

  select invitation.* into v_invitation
    from public.rewards_partner_invitations invitation
   where invitation.access_id = v_access.id
   for update;

  if found then
    if v_invitation.user_id <> p_user_id
       or v_invitation.partner_id <> p_partner_id
       or v_invitation.role <> p_role
       or v_invitation.status not in ('pending', 'failed') then
      return;
    end if;
    update public.rewards_partner_invitations
       set token_hash = p_token_hash,
           status = 'pending',
           authorised_by = p_authorised_by,
           expires_at = p_expires_at,
           claim_id = null,
           claim_expires_at = null,
           last_error_code = null,
           revoked_at = null
     where id = v_invitation.id;
    v_state := 'reissued';
  else
    insert into public.rewards_partner_invitations
      (id, access_id, user_id, partner_id, role, token_hash, status,
       authorised_by, expires_at)
    values
      (p_invitation_id, v_access.id, p_user_id, p_partner_id, p_role,
       p_token_hash, 'pending', p_authorised_by, p_expires_at)
    returning * into v_invitation;
    v_state := 'created';
  end if;

  insert into public.audit_logs
    (actor_id, action, entity_type, entity_id, after, context)
  values (
    p_authorised_by,
    case when v_state = 'created'
      then 'partner_invitation.provisioned'
      else 'partner_invitation.reissued' end,
    'rewards_partner_invitation',
    v_invitation.id,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object(
      'partner_id', p_partner_id,
      'user_id', p_user_id,
      'role', p_role
    )
  );

  return query select v_invitation.id, v_access.id, v_state;
end;
$$;

-- Called only after the Rewards API has revoked its exact staff row. This
-- transaction then revokes the web assignment and invitation together.
create or replace function public.revoke_rewards_partner_invitation(
  p_invitation_id uuid,
  p_user_id uuid,
  p_partner_id uuid,
  p_role text,
  p_authorised_by uuid,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_access_id uuid;
  v_invitation_status text;
  v_access_status text;
begin
  if p_role <> 'readonly'
     or length(trim(p_reason)) not between 3 and 1000
     or not exists (
       select 1 from public.profiles profile
        where profile.id = p_authorised_by and profile.role = 'super_admin'
     ) then
    return false;
  end if;

  select invitation.access_id, invitation.status, access.status
    into v_access_id, v_invitation_status, v_access_status
    from public.rewards_partner_invitations invitation
    join public.rewards_partner_access access
      on access.id = invitation.access_id
     and access.user_id = invitation.user_id
     and access.partner_id = invitation.partner_id
     and access.role = invitation.role
   where invitation.id = p_invitation_id
     and invitation.user_id = p_user_id
     and invitation.partner_id = p_partner_id
     and invitation.role = p_role
   for update of invitation, access;
  if not found then return false; end if;
  if v_invitation_status = 'revoked' and v_access_status = 'revoked' then
    return true;
  end if;

  update public.rewards_partner_access
     set status = 'revoked'
   where id = v_access_id and status in ('invited', 'active', 'suspended', 'revoked');
  if not found then return false; end if;

  update public.rewards_partner_invitations
     set status = 'revoked',
         revoked_at = coalesce(revoked_at, now()),
         claim_id = null,
         claim_expires_at = null,
         last_error_code = null
   where id = p_invitation_id
     and status in ('pending', 'activating', 'active', 'failed', 'revoked');
  if not found then return false; end if;

  insert into public.audit_logs
    (actor_id, action, entity_type, entity_id, after, context)
  values (
    p_authorised_by,
    'partner_invitation.revoked',
    'rewards_partner_invitation',
    p_invitation_id,
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object(
      'partner_id', p_partner_id,
      'user_id', p_user_id,
      'role', p_role,
      'reason', trim(p_reason)
    )
  );
  return true;
end;
$$;

-- Revocation before first acceptance is valid and retains accepted_at = null.
alter table public.rewards_partner_access
  drop constraint rewards_partner_access_acceptance_coherent;
alter table public.rewards_partner_access
  add constraint rewards_partner_access_acceptance_coherent check (
    (status = 'invited' and accepted_at is null)
    or
    (status in ('active', 'suspended') and accepted_at is not null)
    or
    (status = 'revoked')
  );

revoke execute on function public.provision_rewards_partner_invitation(
  uuid, uuid, uuid, text, text, uuid, timestamptz
) from public, anon, authenticated;
revoke execute on function public.revoke_rewards_partner_invitation(
  uuid, uuid, uuid, text, uuid, text
) from public, anon, authenticated;

grant execute on function public.provision_rewards_partner_invitation(
  uuid, uuid, uuid, text, text, uuid, timestamptz
) to service_role;
grant execute on function public.revoke_rewards_partner_invitation(
  uuid, uuid, uuid, text, uuid, text
) to service_role;

commit;
