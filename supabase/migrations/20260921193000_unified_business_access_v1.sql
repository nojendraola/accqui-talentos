-- Accqui v1 has one editable business access level. Keep the legacy role
-- values in storage for backwards compatibility, but only allow new bootstrap
-- invitations to use the existing manager permission set.

begin;

alter function public.provision_rewards_partner_invitation(
  uuid, uuid, uuid, text, text, uuid, timestamptz
) rename to provision_rewards_partner_invitation_legacy_roles;

revoke execute on function public.provision_rewards_partner_invitation_legacy_roles(
  uuid, uuid, uuid, text, text, uuid, timestamptz
) from public, anon, authenticated, service_role;

create function public.provision_rewards_partner_invitation(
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
begin
  if p_role <> 'manager' then
    return;
  end if;

  return query
  select result.invitation_id, result.access_id, result.provision_state
    from public.provision_rewards_partner_invitation_legacy_roles(
      p_invitation_id,
      p_user_id,
      p_partner_id,
      p_role,
      p_token_hash,
      p_authorised_by,
      p_expires_at
    ) as result;
end;
$$;

revoke execute on function public.provision_rewards_partner_invitation(
  uuid, uuid, uuid, text, text, uuid, timestamptz
) from public, anon, authenticated;

grant execute on function public.provision_rewards_partner_invitation(
  uuid, uuid, uuid, text, text, uuid, timestamptz
) to service_role;

commit;
