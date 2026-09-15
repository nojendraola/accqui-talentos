-- 0042_rewards_partner_access_inviter_index.sql
-- Cover the nullable auth.users foreign key used for invitation audit queries
-- and delete-set-null maintenance.

create index rewards_partner_access_invited_by_idx
  on public.rewards_partner_access (invited_by)
  where invited_by is not null;
