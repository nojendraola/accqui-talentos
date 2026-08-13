-- verify-0027-rls.sql — structural + behavioural checks for migration 0027.
--
-- RUN THIS AFTER APPLYING 0027, in the Supabase SQL editor.
--
-- WHY THIS FILE EXISTS: Vitest cannot test RLS. The unit suite proves the
-- TypeScript twin of the occupancy arithmetic; only Postgres can prove that the
-- policies actually deny what we think they deny. Nothing in CI runs this — it
-- is a founder-operated verification, like scripts/retention-purge.sql.
--
-- SAFETY: wrapped in a transaction that ROLLS BACK. It creates throwaway rows,
-- asserts against them, and leaves no trace. It never touches move_in_* or any
-- existing table.
--
-- HOW TO RUN IT SAFELY. The top-level `begin; ... rollback;` below is honoured by
-- the Supabase SQL editor and by psql. It is NOT guaranteed by every client — an
-- API/MCP wrapper may autocommit each statement, in which case the rollback never
-- happens and the throwaway rows are left in production.
--
-- If you are running this through anything other than the SQL editor or psql, use
-- the sentinel pattern instead: put the whole body in ONE `do $$ ... $$` block and
-- end it with `raise exception 'SENTINEL|<results>'`. A single statement is atomic
-- under every client, the exception forces the rollback, and the results come back
-- in the error message. That is how the 2026-08-12 post-0028 verification was run
-- (15/15 assertions passed, zero rows left behind).
--
-- Include a POSITIVE CONTROL whichever way you run it: assert that a legitimate
-- occupant CAN read their own property, and check
-- has_table_privilege('authenticated', ..., 'SELECT'/'INSERT'). Without it, a
-- missing GRANT produces zero rows everywhere and looks exactly like RLS working.
--
-- Every assertion raises an exception on failure, so the first failure stops the
-- script and names itself. A clean run prints 'ALL 0027 CHECKS PASSED'.

begin;

-- ── A. Structure ───────────────────────────────────────────────────────────
do $$
declare
  v_count integer;
  v_expected text[] := array[
    'properties','property_address_anchors','tenancies','property_occupancies',
    'property_rooms','room_occupancy_assignments','property_invitations'
  ];
begin
  select count(*) into v_count
  from pg_tables
  where schemaname = 'public' and tablename = any(v_expected);
  if v_count <> 7 then
    raise exception 'A1 FAILED: expected 7 tables, found %', v_count;
  end if;

  -- RLS must be ON everywhere. The repo's auto-enable event trigger swallows
  -- its exception, so this is checking the explicit ALTER, not the backstop.
  select count(*) into v_count
  from pg_tables
  where schemaname = 'public' and tablename = any(v_expected) and rowsecurity = true;
  if v_count <> 7 then
    raise exception 'A2 FAILED: RLS enabled on only % of 7 tables', v_count;
  end if;

  -- THE DENY-ALL TABLE. property_address_anchors must have ZERO policies:
  -- RLS on + no policy = no authenticated role can read precise coordinates by
  -- any route. If a policy ever appears here, that guarantee is gone.
  select count(*) into v_count
  from pg_policies
  where schemaname = 'public' and tablename = 'property_address_anchors';
  if v_count <> 0 then
    raise exception
      'A3 FAILED: property_address_anchors has % policies — it MUST be deny-all', v_count;
  end if;

  raise notice 'A. structure OK';
end $$;

-- ── B. Occupancy period arithmetic (the security-critical boundary) ────────
do $$
begin
  -- BACK-TO-BACK MUST NOT OVERLAP. A ends 31 Aug, B starts 1 Sep.
  if public.occupancy_period('2026-01-01','2026-08-31')
     && public.occupancy_period('2026-09-01', null) then
    raise exception 'B1 FAILED: back-to-back occupancies overlap';
  end if;

  -- Same-day changeover IS an overlap: both were there that day.
  if not (public.occupancy_period('2026-01-01','2026-08-31')
          && public.occupancy_period('2026-08-31', null)) then
    raise exception 'B2 FAILED: same-day changeover does not overlap';
  end if;

  -- Ordinary co-residency.
  if not (public.occupancy_period('2026-09-01', null)
          && public.occupancy_period('2027-01-01', null)) then
    raise exception 'B3 FAILED: concurrent open occupancies do not overlap';
  end if;

  -- A returning occupant's two periods must stay separate.
  if public.occupancy_period('2025-09-01','2026-08-31')
     && public.occupancy_period('2027-09-01', null) then
    raise exception 'B4 FAILED: a returning occupant''s periods overlap';
  end if;

  raise notice 'B. occupancy_period OK';
end $$;

-- ── C. Behavioural guards, against real rows ──────────────────────────────
do $$
declare
  v_user_a uuid;
  v_user_b uuid;
  v_prop_a uuid;
  v_prop_b uuid;
  v_occ_a uuid;
  v_shared_room uuid;
  v_private_room uuid;
  v_room_b uuid;
  v_failed boolean;
begin
  -- Borrow two existing auth users; the FK requires real ones.
  select id into v_user_a from auth.users order by created_at limit 1;
  select id into v_user_b from auth.users where id <> v_user_a order by created_at limit 1;
  if v_user_a is null or v_user_b is null then
    raise notice 'C. SKIPPED — needs two auth.users rows';
    return;
  end if;

  insert into public.properties
    (normalized_address, address_line1, postcode, jurisdiction, created_by)
  values ('1 Test St, Leeds, LS1 1AA', '1 Test St', 'LS11AA', 'ENGLAND', v_user_a)
  returning id into v_prop_a;

  insert into public.properties
    (normalized_address, address_line1, postcode, jurisdiction, created_by)
  values ('2 Other Rd, Leeds, LS2 2BB', '2 Other Rd', 'LS22BB', 'ENGLAND', v_user_b)
  returning id into v_prop_b;

  insert into public.property_occupancies
    (property_id, user_id, status, can_manage, starts_on, occupancy_source)
  values (v_prop_a, v_user_a, 'ACTIVE', true, current_date, 'SELF_CREATED')
  returning id into v_occ_a;

  insert into public.property_rooms (property_id, room_type, display_name, scope)
  values (v_prop_a, 'kitchen', 'Kitchen', 'SHARED') returning id into v_shared_room;

  insert into public.property_rooms (property_id, room_type, display_name, scope)
  values (v_prop_a, 'bedroom', 'Bedroom 1', 'PRIVATE') returning id into v_private_room;

  insert into public.property_rooms (property_id, room_type, display_name, scope)
  values (v_prop_b, 'bedroom', 'Bedroom 1', 'PRIVATE') returning id into v_room_b;

  -- C1. A SHARED room must not be assignable as someone's private room.
  v_failed := false;
  begin
    insert into public.room_occupancy_assignments
      (property_id, room_id, property_occupancy_id, starts_on)
    values (v_prop_a, v_shared_room, v_occ_a, current_date);
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C1 FAILED: a SHARED room was assigned to an occupancy';
  end if;

  -- C2. CROSS-PROPERTY assignment must be impossible. Property B's bedroom
  -- cannot be assigned to an occupancy at property A — the composite FKs make
  -- this a structural impossibility rather than a checked one.
  v_failed := false;
  begin
    insert into public.room_occupancy_assignments
      (property_id, room_id, property_occupancy_id, starts_on)
    values (v_prop_a, v_room_b, v_occ_a, current_date);
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C2 FAILED: a room from another property was assigned';
  end if;

  -- C3. A legitimate private assignment must succeed.
  insert into public.room_occupancy_assignments
    (property_id, room_id, property_occupancy_id, starts_on)
  values (v_prop_a, v_private_room, v_occ_a, current_date);

  -- C4. Room scope must not flip once assigned (the release-then-flip bypass).
  v_failed := false;
  begin
    update public.property_rooms set scope = 'SHARED' where id = v_private_room;
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C4 FAILED: an assigned PRIVATE room was flipped to SHARED';
  end if;

  -- C5. A room with no scope must be refused — no default may exist.
  v_failed := false;
  begin
    insert into public.property_rooms (property_id, room_type, display_name)
    values (v_prop_a, 'bedroom', 'Unclassified');
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C5 FAILED: a room was created without a scope';
  end if;

  -- C6. THE BACKDATE RULE. An invitation reaching far back must be refused.
  v_failed := false;
  begin
    insert into public.property_invitations
      (property_id, invited_by_occupancy_id, invited_email, token_hash, proposed_starts_on)
    values (v_prop_a, v_occ_a, 'mallory@example.com', 'deadbeef-c6', current_date - 3650);
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C6 FAILED: an invitation was backdated 10 years';
  end if;

  -- C7. An invitation before the INVITER's own start must be refused.
  v_failed := false;
  begin
    insert into public.property_invitations
      (property_id, invited_by_occupancy_id, invited_email, token_hash, proposed_starts_on)
    values (v_prop_a, v_occ_a, 'mallory2@example.com', 'deadbeef-c7', current_date - 1);
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C7 FAILED: an invitation predated the inviting occupancy';
  end if;

  -- C8. A normal invitation must succeed.
  insert into public.property_invitations
    (property_id, invited_by_occupancy_id, invited_email, token_hash, proposed_starts_on)
  values (v_prop_a, v_occ_a, 'friend@example.com', 'deadbeef-c8', current_date);

  -- C9. An occupancy reaching back before the property existed must be refused.
  v_failed := false;
  begin
    insert into public.property_occupancies
      (property_id, user_id, status, starts_on, occupancy_source)
    values (v_prop_a, v_user_b, 'ACTIVE', current_date - 3650, 'SELF_CREATED');
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C9 FAILED: an occupancy was created 10 years before the property';
  end if;

  -- C10. An occupancy's user_id must be immutable — re-pointing it would
  -- silently transfer whatever that occupancy comes to own.
  v_failed := false;
  begin
    update public.property_occupancies set user_id = v_user_b where id = v_occ_a;
    v_failed := true;
  exception when others then null;
  end;
  if v_failed then
    raise exception 'C10 FAILED: an occupancy was re-pointed to another user';
  end if;

  -- C11. A tenancy from another property must not attach to this occupancy.
  declare v_tenancy_b uuid;
  begin
    insert into public.tenancies (property_id, status) values (v_prop_b, 'ACTIVE')
    returning id into v_tenancy_b;
    v_failed := false;
    begin
      update public.property_occupancies set tenancy_id = v_tenancy_b where id = v_occ_a;
      v_failed := true;
    exception when others then null;
    end;
    if v_failed then
      raise exception 'C11 FAILED: a tenancy from another property attached to an occupancy';
    end if;
  end;

  raise notice 'C. guards OK';
end $$;

-- ── D. Policy shape ────────────────────────────────────────────────────────
-- Reads are policy-gated; writes have NO policy, so PostgREST refuses direct
-- writes from a user JWT and every mutation must go through a server action.
do $$
declare
  v_write_policies integer;
begin
  select count(*) into v_write_policies
  from pg_policies
  where schemaname = 'public'
    and tablename in ('properties','tenancies','property_occupancies',
                      'property_rooms','room_occupancy_assignments','property_invitations')
    and cmd <> 'SELECT';
  if v_write_policies <> 0 then
    raise exception
      'D1 FAILED: % non-SELECT policies exist; writes must go through server actions',
      v_write_policies;
  end if;
  raise notice 'D. policy shape OK';
end $$;

-- ── E. V1 is untouched ─────────────────────────────────────────────────────
do $$
declare
  v_storage_policies integer;
begin
  select count(*) into v_storage_policies from pg_policies where schemaname = 'storage';
  raise notice 'E. storage.objects policy count = % (0027 must not have changed this)',
    v_storage_policies;
end $$;

-- ── F. THE POLICIES THEMSELVES, exercised as a real authenticated user ────
-- Sections A–E prove structure and guards. Only this section proves that the
-- SELECT policies actually deny what we believe they deny: it switches to the
-- `authenticated` role and sets a JWT claim, so auth.uid() resolves and RLS is
-- genuinely in force. Everything above runs as the owner, for which RLS is
-- bypassed — structure checks alone would happily pass on a wide-open table.
--
-- DIAGNOSING A FAILURE HERE — the two causes need opposite fixes:
--   'permission denied for table ...' means the `authenticated` role has no
--   table-level GRANT. Like 0012, this migration relies on Supabase's default
--   privileges for new public tables and grants nothing explicitly. If that
--   assumption is wrong, F1 fails and the SELECT policies are moot — occupants
--   would be able to read nothing at all, and the fix is a GRANT.
--   A clean 0-row result where a row was expected (or vice versa) is a POLICY
--   defect, and the fix is in the policy or its helper.
do $$
declare
  v_user_a uuid;
  v_user_b uuid;
  v_prop_a uuid;
  v_prop_b uuid;
  v_occ_a uuid;
  v_seen integer;
begin
  select id into v_user_a from auth.users order by created_at limit 1;
  select id into v_user_b from auth.users where id <> v_user_a order by created_at limit 1;
  if v_user_a is null or v_user_b is null then
    raise notice 'F. SKIPPED — needs two auth.users rows';
    return;
  end if;

  insert into public.properties
    (normalized_address, address_line1, postcode, jurisdiction, created_by)
  values ('10 Policy St, Leeds, LS3 3CC', '10 Policy St', 'LS33CC', 'ENGLAND', v_user_a)
  returning id into v_prop_a;

  insert into public.properties
    (normalized_address, address_line1, postcode, jurisdiction, created_by)
  values ('11 Other St, Leeds, LS4 4DD', '11 Other St', 'LS44DD', 'ENGLAND', v_user_b)
  returning id into v_prop_b;

  -- A occupies property A only.
  insert into public.property_occupancies
    (property_id, user_id, status, can_manage, starts_on, occupancy_source)
  values (v_prop_a, v_user_a, 'ACTIVE', true, current_date, 'SELF_CREATED')
  returning id into v_occ_a;

  insert into public.property_rooms (property_id, room_type, display_name, scope)
  values (v_prop_a, 'kitchen', 'Kitchen', 'SHARED');
  insert into public.property_rooms (property_id, room_type, display_name, scope)
  values (v_prop_b, 'kitchen', 'Kitchen', 'SHARED');

  insert into public.property_address_anchors
    (property_id, provider, latitude, longitude, coordinate_quality)
  values (v_prop_a, 'test', 53.8008, -1.5491, 'APPROXIMATE');

  -- ── Become user A ──
  set local role authenticated;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user_a, 'role', 'authenticated')::text, true);

  -- F1. A sees their own property.
  select count(*) into v_seen from public.properties where id = v_prop_a;
  if v_seen <> 1 then
    raise exception 'F1 FAILED: an occupant cannot read their own property';
  end if;

  -- F2. A does NOT see property B. THE cross-property assertion.
  select count(*) into v_seen from public.properties where id = v_prop_b;
  if v_seen <> 0 then
    raise exception 'F2 FAILED: user A can read an unrelated property';
  end if;

  -- F3. A does not see property B's rooms.
  select count(*) into v_seen from public.property_rooms where property_id = v_prop_b;
  if v_seen <> 0 then
    raise exception 'F3 FAILED: user A can read another property''s rooms';
  end if;

  -- F4. THE DENY-ALL TABLE. Precise coordinates must be unreadable even for the
  -- occupant's OWN property — there is no policy, so this must return 0.
  select count(*) into v_seen from public.property_address_anchors;
  if v_seen <> 0 then
    raise exception
      'F4 FAILED: property_address_anchors returned % rows to an authenticated user', v_seen;
  end if;

  -- F5. Writes must be refused: the property tables carry SELECT policies only,
  -- so every mutation has to go through a server action on the service role.
  declare v_wrote boolean := false;
  begin
    begin
      insert into public.property_rooms (property_id, room_type, display_name, scope)
      values (v_prop_a, 'bedroom', 'Sneaky', 'PRIVATE');
      v_wrote := true;
    exception when others then null;
    end;
    if v_wrote then
      raise exception 'F5 FAILED: an authenticated user inserted a room directly';
    end if;
  end;

  -- F6. A cannot grant themselves an occupancy at property B.
  declare v_wrote boolean := false;
  begin
    begin
      insert into public.property_occupancies
        (property_id, user_id, status, starts_on, occupancy_source)
      values (v_prop_b, v_user_a, 'ACTIVE', current_date, 'SELF_CREATED');
      v_wrote := true;
    exception when others then null;
    end;
    if v_wrote then
      raise exception 'F6 FAILED: user A self-assigned an occupancy at property B';
    end if;
  end;

  -- ── Become user B, who occupies nothing ──
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user_b, 'role', 'authenticated')::text, true);

  -- F7. B sees neither property (B has no occupancy anywhere).
  select count(*) into v_seen from public.properties
  where id in (v_prop_a, v_prop_b);
  if v_seen <> 0 then
    raise exception 'F7 FAILED: a non-occupant read % properties', v_seen;
  end if;

  -- F8. B cannot read A's invitations.
  select count(*) into v_seen from public.property_invitations;
  if v_seen <> 0 then
    raise exception 'F8 FAILED: a non-occupant read invitations';
  end if;

  reset role;
  raise notice 'F. RLS policies OK';
end $$;

do $$ begin raise notice 'ALL 0027 CHECKS PASSED'; end $$;

rollback;
