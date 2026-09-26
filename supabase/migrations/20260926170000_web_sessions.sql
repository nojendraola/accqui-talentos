-- Server-side web sessions for accqui.com.
--
-- accqui.com is served through Firebase Hosting, which forwards only one cookie
-- to the app, `__session`, so Supabase's own `sb-*` session cookies never
-- arrive and no sign-in could persist. The web app now keeps the session
-- @supabase/ssr would have put in those cookies here, and puts only an opaque
-- random ID in `__session` (src/lib/supabase/web-session.ts). A bridge until web
-- sign-in moves to Firebase Authentication.
--
-- Security: the table holds Supabase access and refresh tokens. Row level
-- security is enabled with NO policies and the browser-facing roles are
-- revoked, so only the server (service role) can read or write. Rows are keyed
-- by the SHA-256 of the cookie's ID, never the ID itself.

begin;

create table public.web_sessions (
  id_hash text primary key check (id_hash ~ '^[0-9a-f]{64}$'),
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 65536),
  user_id uuid references auth.users (id) on delete cascade,
  session_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- A row is either sign-in-in-progress (no user, no session expiry) or signed in (both).
  constraint web_sessions_signed_in_complete check ((user_id is null) = (session_expires_at is null))
);

create index web_sessions_expires_idx on public.web_sessions (expires_at);
create index web_sessions_user_idx on public.web_sessions (user_id) where user_id is not null;

alter table public.web_sessions enable row level security;
revoke all on public.web_sessions from public, anon, authenticated;

-- A sign-in in progress (a PKCE verifier only). Never overwrites a signed-in row.
create function public.web_session_save_pre_auth(p_id_hash text, p_data jsonb, p_ttl_seconds integer)
returns void
language sql
security invoker
set search_path = public, pg_temp
as $$
  insert into public.web_sessions (id_hash, data, expires_at)
  values (p_id_hash, p_data, now() + make_interval(secs => p_ttl_seconds))
  on conflict (id_hash) do update
     set data = excluded.data, updated_at = now(), expires_at = excluded.expires_at
   where web_sessions.user_id is null;
$$;

-- A signed-in session. It only ever moves forward: a write for another user,
-- or one whose session expires earlier than the stored one (a slow request
-- carrying a spent refresh token), is ignored. Returns whether it wrote.
create function public.web_session_save(
  p_id_hash text,
  p_data jsonb,
  p_user_id uuid,
  p_session_expires_at timestamptz,
  p_ttl_seconds integer
)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  wrote boolean;
begin
  insert into public.web_sessions (id_hash, data, user_id, session_expires_at, expires_at)
  values (p_id_hash, p_data, p_user_id, p_session_expires_at, now() + make_interval(secs => p_ttl_seconds))
  on conflict (id_hash) do update
     set data = excluded.data,
         session_expires_at = excluded.session_expires_at,
         updated_at = now(),
         expires_at = excluded.expires_at
   where web_sessions.user_id = excluded.user_id
     and excluded.session_expires_at >= web_sessions.session_expires_at
  returning true into wrote;

  -- Expired rows are useless; sweep them now and then instead of on a schedule.
  if random() < 0.01 then
    delete from public.web_sessions where expires_at < now() - interval '1 day';
  end if;

  return coalesce(wrote, false);
end;
$$;

revoke execute on function public.web_session_save_pre_auth(text, jsonb, integer) from public, anon, authenticated;
revoke execute on function public.web_session_save(text, jsonb, uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.web_session_save_pre_auth(text, jsonb, integer) to service_role;
grant execute on function public.web_session_save(text, jsonb, uuid, timestamptz, integer) to service_role;

commit;
