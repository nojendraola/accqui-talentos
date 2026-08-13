-- verify-0029-rls.sql — runtime authorization checks for the inspection domain.
--
-- RUN THIS AFTER APPLYING 0029.
--
-- WHY IT EXISTS: Vitest proves the TypeScript twins of these rules. Only
-- Postgres can prove the POLICIES deny what we think they deny, and only a
-- real role switch proves it — running as the owner bypasses RLS entirely, so a
-- structure-only check would pass against a wide-open table.
--
-- ── HOW TO RUN IT SAFELY ───────────────────────────────────────────────────
-- The whole body is ONE `do $$ ... $$` block ending in a deliberate
-- `raise exception 'SENTINEL|<results>'`. That is not a failure: it is how the
-- results come back AND how the rollback is guaranteed. A single statement is
-- atomic under every client, including API/MCP wrappers that autocommit and
-- would silently ignore a top-level `rollback;`. Nothing is left behind.
--
-- Read the results out of the error message. Every assertion should say PASS.
--
-- POSITIVE CONTROLS are included on purpose. Without them a missing GRANT
-- produces zero rows everywhere and looks exactly like RLS working.

do $$
declare
  ua uuid; ub uuid; uc uuid;
  pa uuid; pb uuid;                       -- property A (ours), property B (other)
  t1 uuid; t2 uuid; t3 uuid;              -- three tenancies at property A (HMO)
  o_ola uuid; o_sarah uuid; o_adam uuid;  -- overlapping occupancies at A
  o_future uuid;                          -- occupancy starting long after
  o_b uuid;                               -- occupancy at property B
  insp uuid; insp_b uuid;
  p_ola uuid; p_sarah uuid;
  r_kitchen uuid; r_bed1 uuid; r_b uuid;
  ir_kitchen uuid; ir_bed1 uuid;
  n int; r text := ''; wrote bool; ok bool;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  select id into uc from auth.users where id not in (ua, ub) order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  r := r || format('GRANTs sel_insp=%s ins_rooms=%s; ',
    has_table_privilege('authenticated','public.property_inspections','SELECT'),
    has_table_privilege('authenticated','public.inspection_rooms','INSERT'));

  -- ── Fixtures ──
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('24 Example Street','24 Example Street','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('9 Other Road','9 Other Road','LS72BB','ENGLAND',ub) returning id into pb;

  -- ROOM-BY-ROOM HMO: three separate tenancies at ONE property.
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t1;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t2;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t3;

  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ua,t1,'ACTIVE',true,current_date,'SELF_CREATED') returning id into o_ola;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,t2,'ACTIVE',false,current_date,'INVITATION') returning id into o_sarah;
  if uc is not null then
    insert into public.property_occupancies
      (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
    values (pa,uc,t3,'ACTIVE',false,current_date,'INVITATION') returning id into o_adam;
  end if;

  insert into public.property_occupancies
    (property_id,user_id,status,can_manage,starts_on,occupancy_source)
  values (pb,ub,'ACTIVE',true,current_date,'SELF_CREATED') returning id into o_b;

  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'kitchen','Kitchen','SHARED') returning id into r_kitchen;
  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'bedroom','Bedroom 1','PRIVATE') returning id into r_bed1;
  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pb,'bedroom','Bedroom 1','PRIVATE') returning id into r_b;

  -- Bedroom 1 belongs to Ola for a period covering the inspection.
  insert into public.room_occupancy_assignments
    (property_id,room_id,property_occupancy_id,starts_on)
  values (pa,r_bed1,o_ola,current_date);

  -- The inspection, via the real RPC (proves it is atomic and produces a LEAD
  -- participant and the room snapshot).
  select public.create_property_inspection(
    pa, o_ola, now(), now() + interval '14 days') into insp;

  select count(*) into n from public.inspection_rooms where inspection_id = insp;
  r := r || format('A1 room-snapshot-materialised(2)=%s; ',
    case when n = 2 then 'PASS' else 'FAIL('||n||')' end);

  select id into p_ola from public.inspection_participants
   where inspection_id = insp and property_occupancy_id = o_ola;
  r := r || format('A2 creator-is-LEAD=%s; ',
    case when exists (select 1 from public.inspection_participants
      where id = p_ola and role='LEAD' and status='ACTIVE') then 'PASS' else 'FAIL' end);

  select id into ir_kitchen from public.inspection_rooms
   where inspection_id = insp and property_room_id = r_kitchen;
  select id into ir_bed1 from public.inspection_rooms
   where inspection_id = insp and property_room_id = r_bed1;

  -- HMO: Sarah (a DIFFERENT tenancy) joins the SAME inspection.
  insert into public.inspection_participants
    (inspection_id,property_id,property_occupancy_id,role,status)
  values (insp,pa,o_sarah,'CONTRIBUTOR','ACTIVE') returning id into p_sarah;
  r := r || 'A3 HMO-cross-tenancy-participant=PASS; ';

  if uc is not null then
    insert into public.inspection_participants
      (inspection_id,property_id,property_occupancy_id,role,status)
    values (insp,pa,o_adam,'CONTRIBUTOR','ACTIVE');
    r := r || 'A4 third-tenancy-participant=PASS; ';
  else
    r := r || 'A4 third-tenancy-participant=SKIPPED(needs 3 users); ';
  end if;

  -- ── A5. A FUTURE occupant must be refused as a participant ──
  -- NOTE the ordering: user B already holds a LIVE occupancy here, and
  -- property_occupancies_one_live (0027) permits only one per person per
  -- property. Revoke it first, or this insert fails with 23505 for the wrong
  -- reason and the real assertion never runs.
  update public.property_occupancies set status='REVOKED' where id = o_sarah;
  insert into public.property_occupancies
    (property_id,user_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,'ACTIVE',false,current_date + 400,'INVITATION')
  returning id into o_future;
  wrote := false;
  begin
    insert into public.inspection_participants
      (inspection_id,property_id,property_occupancy_id,role,status)
    values (insp,pa,o_future,'CONTRIBUTOR','ACTIVE');
    wrote := true;
  exception when others then null; end;
  r := r || format('A5 future-occupant-refused=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ── A6. Cross-property room attachment must be unrepresentable ──
  wrote := false;
  begin
    insert into public.inspection_rooms
      (inspection_id,property_id,property_room_id,room_scope,
       display_name_snapshot,room_type_snapshot)
    values (insp,pa,r_b,'PRIVATE','Smuggled','bedroom');
    wrote := true;
  exception when others then null; end;
  r := r || format('A7 cross-property-room-refused=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ── A8. PRIVATE room claim: Sarah must not take Ola's bedroom ──
  wrote := false;
  begin
    update public.inspection_rooms
       set assigned_participant_id = p_sarah, claimed_at = now(),
           claim_expires_at = now() + interval '15 minutes'
     where id = ir_bed1;
    wrote := true;
  exception when others then null; end;
  r := r || format('A8 private-room-wrong-occupant-refused=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- ── A9. PRIVATE room claim by the assigned occupant succeeds ──
  update public.inspection_rooms
     set assigned_participant_id = p_ola, claimed_at = now(),
         claim_expires_at = now() + interval '15 minutes'
   where id = ir_bed1;
  r := r || 'A9 private-room-correct-occupant-allowed=PASS; ';

  -- ── A10. SHARED room claim by any participant succeeds ──
  update public.inspection_rooms
     set assigned_participant_id = p_sarah, claimed_at = now(),
         claim_expires_at = now() + interval '15 minutes'
   where id = ir_kitchen;
  r := r || 'A10 shared-room-any-participant-allowed=PASS; ';

  -- ── A10b. TEMPORAL room assignment — the case that must not regress.
  -- An assignment must OVERLAP the inspection window. "Currently assigned" is
  -- not the test: a room changing hands must not reach back into a running or
  -- historical inspection. Note starts_on moves too — assignment_date_order
  -- (0027) forbids ends_on < starts_on, so shifting only ends_on fails for the
  -- wrong reason.
  update public.inspection_rooms set assigned_participant_id=null, claimed_at=null,
     claim_expires_at=null where id = ir_bed1;
  update public.room_occupancy_assignments
     set starts_on = current_date - 10, ends_on = current_date - 1 where room_id = r_bed1;
  wrote := false;
  begin
    update public.inspection_rooms set assigned_participant_id = p_ola, claimed_at = now(),
      claim_expires_at = now() + interval '15 minutes' where id = ir_bed1;
    wrote := true;
  exception when others then null; end;
  r := r || format('A10b assignment-ENDED-before-window-denied=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  update public.room_occupancy_assignments
     set starts_on = current_date + 300, ends_on = null where room_id = r_bed1;
  wrote := false;
  begin
    update public.inspection_rooms set assigned_participant_id = p_ola, claimed_at = now(),
      claim_expires_at = now() + interval '15 minutes' where id = ir_bed1;
    wrote := true;
  exception when others then null; end;
  r := r || format('A10c assignment-STARTS-after-window-denied=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);
  update public.room_occupancy_assignments
     set starts_on = current_date, ends_on = null where room_id = r_bed1;

  -- ── A11. Snapshot columns immutable ──
  wrote := false;
  begin
    update public.inspection_rooms set room_scope = 'SHARED' where id = ir_bed1;
    wrote := true;
  exception when others then null; end;
  r := r || format('A11 room-snapshot-immutable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ── A12. Unbounded / absurd window refused ──
  wrote := false;
  begin
    insert into public.property_inspections
      (property_id,window_starts_at,window_ends_at,created_by_occupancy_id)
    values (pb, now(), now() + interval '400 days', o_b);
    wrote := true;
  exception when others then null; end;
  r := r || format('A13 oversized-window-refused=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ RUNTIME RLS — become each user ══════════════
  set local role authenticated;

  -- Ola: a legitimate overlapping participant.
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_inspections where id = insp;
  r := r || format('B1 participant-reads-inspection=%s; ', case when n=1 then 'PASS' else 'FAIL' end);
  select count(*) into n from public.inspection_rooms where inspection_id = insp;
  r := r || format('B2 participant-reads-rooms(2)=%s; ', case when n=2 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.inspection_participants where inspection_id = insp;
  r := r || format('B3 participant-reads-people=%s; ', case when n>=2 then 'PASS' else 'FAIL' end);

  -- Direct browser-style writes must be refused (RLS: SELECT policies only).
  wrote := false;
  begin
    update public.inspection_rooms set status='COMPLETE', completed_at=now() where id=ir_kitchen;
    wrote := true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.inspection_rooms where id=ir_kitchen and status='COMPLETE';
    r := r || format('B4 direct-UPDATE-denied=%s; ', case when n=0 then 'PASS(0 rows)' else 'FAIL' end);
  else r := r || 'B4 direct-UPDATE-denied=PASS; '; end if;

  wrote := false;
  begin
    insert into public.property_inspections
      (property_id,window_starts_at,window_ends_at,created_by_occupancy_id)
    values (pa, now(), now() + interval '3 days', o_ola);
    wrote := true;
  exception when others then null; end;
  r := r || format('B5 direct-INSERT-denied=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- The creation RPC must not be reachable from a browser role.
  wrote := false;
  begin
    perform public.create_property_inspection(pa, o_ola, now(), now() + interval '3 days');
    wrote := true;
  exception when others then null; end;
  r := r || format('B6 create-RPC-not-callable-by-authenticated=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- Become user B. In this fixture B is "Sarah" — a housemate at property A on a
  -- DIFFERENT TENANCY (t2). B SHOULD see inspection A: that is the room-by-room
  -- HMO assertion, proven at runtime through RLS rather than only in the schema.
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_inspections where id = insp;
  r := r || format('B7 HMO-other-tenancy-housemate-reads-inspection=%s; ',
    case when n=1 then 'PASS' else 'FAIL' end);

  reset role;

  -- ── B8. A user with ONLY a future occupancy must not read the inspection ──
  -- Sarah's overlapping occupancy was already revoked above, so user B's only
  -- standing at property A is now the future one.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_inspections where id = insp;
  r := r || format('B8 future-only-occupant-denied=%s', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  reset role;

  raise exception 'SENTINEL|%', r;
end $$;
