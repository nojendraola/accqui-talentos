-- scripts/verify-0041-photo-counts.sql
-- Post-apply verification for migration 0041 (public.accepted_photo_counts).
--
-- WHY THIS EXISTS. The Move-In Hub's per-room accepted-photo count is a grouped
-- aggregate computed in Postgres (0041). The two rules it enforces IN SQL — count
-- only PHOTO+READY, and scope a PRIVATE room to the viewer's own subject — cannot
-- be exercised by Vitest (it never reaches the database, per AGENTS.md). This
-- script is where those DB-enforced rules are checked, the same way RLS is checked
-- by scripts/verify-0027-rls.sql.
--
-- HOW TO RUN IT SAFELY. Requires 0027–0032 AND 0041 applied, and ≥2 auth.users.
-- The `begin; ... rollback;` leaves no trace. Every assertion RAISES on failure so
-- the first failure stops the run; a passing run ends with `raise exception
-- 'SENTINEL|PASS: …'` — a single statement is atomic under every client (incl.
-- autocommit API/MCP wrappers), the exception forces the rollback, and the PASS
-- line carries the observed counts back.
--
-- WHAT IT PROVES:
--   S. SHARED room  → HOUSEHOLD total: every authorised participant's accepted
--      PHOTO rows, and IDENTICAL for any viewer (o_a and o_b both see 3).
--   P. PRIVATE room → SUBJECT-SCOPED: two occupants have accepted media in the
--      SAME private room (a mid-window reassignment); each viewer sees ONLY their
--      own tally (1), never the folded 2 — the predicate the refactor moved out of
--      the unit-tested TypeScript and into SQL.
--   X. A non-READY (PENDING) PHOTO row is EXCLUDED (household stays 3, not 4).

begin;

do $$
declare
  ua uuid; ub uuid;
  pa uuid; t1 uuid; t2 uuid;
  o_a uuid; o_b uuid;
  insp uuid; p_a uuid; p_b uuid;
  rm_shared uuid; rm_priv uuid;
  ir_shared uuid; ir_priv uuid;
  att_a uuid; att_b uuid; sess_a uuid; sess_b uuid;
  n_shared_a int; n_priv_a int; n_shared_b int; n_priv_b int;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  -- ── Fixture: HMO, a shared kitchen and a private bedroom reassigned mid-window ──
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('24 Example Street','24 Example Street','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t1;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t2;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ua,t1,'ACTIVE',true,current_date - 30,'SELF_CREATED') returning id into o_a;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,t2,'ACTIVE',false,current_date - 30,'INVITATION') returning id into o_b;

  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'kitchen','Kitchen','SHARED') returning id into rm_shared;
  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'bedroom','Bedroom 1','PRIVATE') returning id into rm_priv;

  -- Bedroom 1 was o_a's, then handed to o_b mid-window. The "one live per room"
  -- index (0027) allows only one OPEN assignment, so o_a's is CLOSED (ends day +5)
  -- and o_b's is OPEN (starts day +5). Both overlap the 14-day inspection window,
  -- so the privacy pin (0031) lets BOTH pin media to this room as their subject.
  insert into public.room_occupancy_assignments
    (property_id,room_id,property_occupancy_id,starts_on,ends_on)
  values (pa,rm_priv,o_a,current_date - 30, current_date + 5);
  insert into public.room_occupancy_assignments
    (property_id,room_id,property_occupancy_id,starts_on)
  values (pa,rm_priv,o_b,current_date + 5);

  select public.create_property_inspection(pa,o_a,now(),now()+interval '14 days') into insp;
  update public.property_inspections set status='IN_PROGRESS', started_at=now() where id=insp;
  select id into p_a from public.inspection_participants
   where inspection_id=insp and property_occupancy_id=o_a;
  insert into public.inspection_participants
    (inspection_id,property_id,property_occupancy_id,role,status)
  values (insp,pa,o_b,'CONTRIBUTOR','ACTIVE') returning id into p_b;

  select id into ir_shared from public.inspection_rooms
   where inspection_id=insp and property_room_id=rm_shared;
  select id into ir_priv from public.inspection_rooms
   where inspection_id=insp and property_room_id=rm_priv;
  if ir_shared is null or ir_priv is null then
    raise exception 'SENTINEL|SKIPPED: create_property_inspection did not snapshot both rooms';
  end if;

  -- One capture session per participant (the gate that authorises capture).
  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att_a;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_a,o_a,att_a,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess_a;
  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (pa,insp,p_b,o_b,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att_b;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_b,o_b,att_b,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess_b;

  -- ── Seed PHOTO media, PENDING first (the status machine forbids skipping) ──
  -- SHARED: 2 by o_a + 1 by o_b (household 3), plus 1 by o_a left PENDING (excluded).
  -- PRIVATE: 1 by o_a (subject o_a) + 1 by o_b (subject o_b) — both in rm_priv.
  -- The `ready-%`/`pending-%` idempotency-key prefix drives which reach READY.
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values
    (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'p/x/sh-a1.jpg',now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'ready-shared-a1'),
    (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'p/x/sh-a2.jpg',now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'ready-shared-a2'),
    (pa,insp,ir_shared,rm_shared,p_b,o_b,sess_b,'p/x/sh-b1.jpg',now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'ready-shared-b1'),
    (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'p/x/sh-a3.jpg',now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'pending-shared-a3'),
    (pa,insp,ir_priv,rm_priv,p_a,o_a,sess_a,'p/x/pr-a1.jpg',now()+interval '5 minutes',now()+interval '10 minutes','PRIVATE',o_a,'ready-priv-a1'),
    (pa,insp,ir_priv,rm_priv,p_b,o_b,sess_b,'p/x/pr-b1.jpg',now()+interval '5 minutes',now()+interval '10 minutes','PRIVATE',o_b,'ready-priv-b1');

  -- Drive the `ready-%` rows PENDING → UPLOADED → FINALISING → READY (the guard
  -- validates each transition); the `pending-%` row stays PENDING and is excluded.
  update public.property_media set status='UPLOADED'
    where inspection_id=insp and idempotency_key like 'ready-%';
  update public.property_media set status='FINALISING'
    where inspection_id=insp and idempotency_key like 'ready-%';
  update public.property_media set
    status='READY', sha256=repeat('a',64), mime_type='image/jpeg', size_bytes=204800,
    width=800, height=600, server_received_at=now(), finalised_at=now()
    where inspection_id=insp and idempotency_key like 'ready-%';

  -- ── Call the aggregate as each viewer and read out the two rooms ──
  select accepted_photo_count into n_shared_a
    from public.accepted_photo_counts(insp,o_a) where inspection_room_id=ir_shared;
  select accepted_photo_count into n_priv_a
    from public.accepted_photo_counts(insp,o_a) where inspection_room_id=ir_priv;
  select accepted_photo_count into n_shared_b
    from public.accepted_photo_counts(insp,o_b) where inspection_room_id=ir_shared;
  select accepted_photo_count into n_priv_b
    from public.accepted_photo_counts(insp,o_b) where inspection_room_id=ir_priv;

  -- S. Shared is the household total (2+1) for BOTH viewers; PENDING excluded.
  if coalesce(n_shared_a,-1) <> 3 then
    raise exception 'FAIL S1: shared count for o_a = % (expected 3: 2 by o_a + 1 by o_b, PENDING excluded)', n_shared_a;
  end if;
  if coalesce(n_shared_b,-1) <> 3 then
    raise exception 'FAIL S2: shared count for o_b = % (expected 3, same household total)', n_shared_b;
  end if;
  -- P. Private is SUBJECT-SCOPED: each viewer sees only their OWN row in the shared
  -- bedroom, never the folded 2. This is the guarantee the SQL predicate now owns.
  if coalesce(n_priv_a,-1) <> 1 then
    raise exception 'FAIL P1: o_a private count = % (expected 1 = o_a own only, NOT o_a+o_b folded)', n_priv_a;
  end if;
  if coalesce(n_priv_b,-1) <> 1 then
    raise exception 'FAIL P2: o_b private count = % (expected 1 = o_b own only)', n_priv_b;
  end if;

  raise exception
    'SENTINEL|PASS: accepted_photo_counts — shared household=3 for both (o_a=%, o_b=%); private subject-scoped, each own only (o_a=%, o_b=%); PENDING excluded.',
    n_shared_a, n_shared_b, n_priv_a, n_priv_b;
end $$;

rollback;
