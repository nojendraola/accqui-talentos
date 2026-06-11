-- 0015 — Sprint 8A: O(1) returning-user lookup for OTP account linking.
--
-- STATUS: pending apply. Run BEFORE deploying the Sprint 8A build, then
-- register in the ledger (docs/DB_BASELINE.md).
--
-- WHY: otp-actions.ts previously called auth.admin.listUsers() with no
-- pagination — first 50 users only. Past 50 accounts, returning users
-- silently got userId = null and their draft was never linked (cross-device
-- resume + portal matching broke with zero error). The installed auth-js
-- (2.107.0) has no getUserByEmail, so the correct fix is a narrow
-- SECURITY DEFINER lookup using GoTrue's own email index.
--
-- SECURITY: definer touches the auth schema, so the blast radius is pinned:
--   - search_path locked to '' (no resolution hijack)
--   - returns ONLY the uuid for an exact (case-insensitive) email
--   - EXECUTE revoked from public/anon/authenticated; service_role only

create or replace function public.get_user_id_by_email(p_email text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$;

revoke execute on function public.get_user_id_by_email(text)
  from public, anon, authenticated;
grant execute on function public.get_user_id_by_email(text) to service_role;
