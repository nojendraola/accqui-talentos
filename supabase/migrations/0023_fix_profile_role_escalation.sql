-- 0023_fix_profile_role_escalation.sql
--
-- SECURITY FIX (critical) — privilege escalation via self-writable role.
--
-- The baseline RLS policy "users update their own profile" on public.profiles
-- (0000_baseline_schema.sql) is:
--     for update to authenticated using (id = auth.uid()) with check (id = auth.uid())
-- with NO column restriction. Postgres RLS is row-level, not column-level, so
-- any authenticated user can UPDATE *any* column of their own row, including
-- `role`. Because is_admin() and authorizeAdmin() both trust profiles.role,
-- a self-registered user (open signup exists at /auth/signup) can PATCH their
-- own profiles row to role='admin' via PostgREST and gain admin access to every
-- /admin/* page — renter names, emails, full home addresses, and more.
--
-- Fix: a BEFORE UPDATE trigger that rejects a role change made by an ordinary
-- authenticated end-user. Legitimate role changes are unaffected:
--   * service_role writes (server-side, no end-user JWT) have auth.uid() = null;
--   * SECURITY DEFINER flows (e.g. the admin-invite path) run under the same
--     null-uid context;
--   * a genuine admin end-user passes is_admin().
-- Only a real, non-admin authenticated caller changing role is blocked.

create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.role is distinct from old.role
     and auth.uid() is not null
     and not public.is_admin() then
    raise exception 'not authorized to change profile role'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_profile_role_escalation on public.profiles;
create trigger prevent_profile_role_escalation
  before update on public.profiles
  for each row execute function public.prevent_profile_role_escalation();
