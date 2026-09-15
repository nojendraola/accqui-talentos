-- 0041_rewards_partner_access_policy_efficiency.sql
-- Consolidate the two permissive SELECT policies added in 0040. The access
-- decision is unchanged, but Postgres evaluates a single policy per row.

begin;

drop policy if exists rewards_partner_access_select_own
  on public.rewards_partner_access;

drop policy if exists rewards_partner_access_select_admin
  on public.rewards_partner_access;

create policy rewards_partner_access_select_authorized
  on public.rewards_partner_access
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    or (select public.is_admin())
  );

commit;
