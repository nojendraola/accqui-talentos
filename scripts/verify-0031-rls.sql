-- verify-0031-rls.sql — runtime checks for property photo evidence.
--
-- RUN THIS AFTER APPLYING 0031.  Status: 0031 IS APPLIED (ledger 20260812160630).
--
-- ── HOW TO RUN IT SAFELY ───────────────────────────────────────────────────
-- The whole body is ONE `do $$ ... $$` block ending in a deliberate
-- `raise exception 'SENTINEL|<results>'`. That is not a failure — it is how the
-- results come back AND how the rollback is guaranteed under every client,
-- including API/MCP wrappers that autocommit and would ignore a top-level
-- `rollback;`. Nothing is left behind.
--
-- POSITIVE CONTROLS are included deliberately: without them a missing GRANT
-- produces zero rows everywhere and looks exactly like RLS working.
--
-- ── WHAT THIS FILE CAN AND CANNOT PROVE ───────────────────────────────────
-- It proves the DATABASE invariants: lineage integrity, privacy pinning, the
-- status machine, provenance immutability and the RLS read boundary.
-- It does NOT prove the SERVICE-layer rules — the feature flag, the upload TTL,
-- the finalisation grace, MIME/dimension validation and the SHA-256 computation
-- live in TypeScript and are covered by tests/unit/media.test.ts and
-- tests/unit/inspection-actor.test.ts. It also cannot touch Supabase Storage,
-- which is outside Postgres transactions — see the report's storage section.

do $$
declare
  ua uuid; ub uuid;
  pa uuid; t1 uuid; t2 uuid;
  o_a uuid; o_b uuid; o_past uuid;
  insp uuid; p_a uuid; p_b uuid;
  rm_shared uuid; rm_priv uuid;
  ir_shared uuid; ir_priv uuid;
  att uuid; sess_a uuid; sess_b uuid;
  m_shared uuid; m_priv uuid;
  n int; r text := ''; wrote bool; sqst text;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  r := r || format('GRANTctl media_sel=%s | ',
    has_table_privilege('authenticated','public.property_media','SELECT'));

  -- ── Fixtures: HMO, two tenancies, a shared room and a private bedroom ──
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
  insert into public.room_occupancy_assignments
    (property_id,room_id,property_occupancy_id,starts_on)
  values (pa,rm_priv,o_a,current_date - 30);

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
  r := r || 'F1 fixtures(HMO,shared+private rooms)=PASS; ';

  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_a,o_a,att,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess_a;

  -- ══════════════ A. VALID LINEAGE ══════════════
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,
          'properties/x/shared-original.jpg',now()+interval '5 minutes',
          now()+interval '10 minutes','SHARED',null,'idem-shared-0001')
  returning id into m_shared;
  r := r || 'A1 SHARED-media-valid-lineage=PASS; ';

  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_priv,rm_priv,p_a,o_a,sess_a,
          'properties/x/private-original.jpg',now()+interval '5 minutes',
          now()+interval '10 minutes','PRIVATE',o_a,'idem-private-0001')
  returning id into m_priv;
  r := r || 'A2 PRIVATE-media-valid-lineage=PASS; ';

  -- ══════════════ B. PRIVACY PINNING ══════════════
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'p/b1.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',o_a,'idem-b1-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('B1 SHARED-with-subject-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_priv,rm_priv,p_a,o_a,sess_a,'p/b2.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','PRIVATE',null,'idem-b2-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('B2 PRIVATE-without-subject-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- The snapshot must match the INSPECTION ROOM's own pinned scope. Claiming a
  -- private bedroom is "SHARED" is the attack this blocks.
  wrote:=false; sqst:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_priv,rm_priv,p_a,o_a,sess_a,'p/b3.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-b3-0001');
    wrote:=true;
  exception when others then get stacked diagnostics sqst = returned_sqlstate; end;
  r := r || format('B3 private-room-relabelled-SHARED-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, sqst);

  -- The subject must be ASSIGNED to that room for the window — not merely an
  -- occupancy at the property.
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_priv,rm_priv,p_b,o_b,sess_a,'p/b4.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','PRIVATE',o_b,'idem-b4-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('B4 unassigned-occupant-as-private-subject-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ C. CROSS-CONTEXT LINEAGE ══════════════
  -- A session belonging to participant A cannot carry participant B's evidence.
  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (pa,insp,p_b,o_b,'PROXIMITY_PASSED',10,20,110,1) returning id into att;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_b,o_b,att,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess_b;

  wrote:=false; sqst:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_b,'p/c1.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-c1-0001');
    wrote:=true;
  exception when others then get stacked diagnostics sqst = returned_sqlstate; end;
  r := r || format('C1 media-citing-other-participants-session-REJECTED=%s(%s=%s); ',
    case when wrote then 'FAIL' else 'PASS' end, sqst,
    case sqst when '23503' then 'compositeFK' else 'other' end);

  -- Participant/occupancy must agree with each other.
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_b,sess_a,'p/c2.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-c2-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C2 participant-occupancy-mismatch-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- A room from another property cannot be attached.
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_priv,p_a,o_a,sess_a,'p/c3.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-c3-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C3 inspection-room-vs-property-room-mismatch-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- Idempotency: same actor + same room + same key = one row.
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'p/c4.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-shared-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C4 duplicate-idempotency-key-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- Two rows can never point at the same bytes.
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'properties/x/shared-original.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-c5-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C5 duplicate-object-path-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ D. STATUS MACHINE ══════════════
  wrote:=false;
  begin update public.property_media set status='READY' where id=m_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('D1 PENDING->READY-skip-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  update public.property_media set status='UPLOADED' where id=m_shared;
  update public.property_media set status='FINALISING' where id=m_shared;
  update public.property_media set
    status='READY', sha256=repeat('a',64), mime_type='image/jpeg', size_bytes=204800,
    width=4032, height=3024, server_received_at=now(), finalised_at=now()
  where id=m_shared;
  r := r || 'D2 PENDING->UPLOADED->FINALISING->READY=PASS; ';

  -- A READY row missing its verified facts is not evidence.
  wrote:=false;
  begin
    update public.property_media set status='UPLOADED' where id=m_priv;
    update public.property_media set status='FINALISING' where id=m_priv;
    update public.property_media set status='READY' where id=m_priv;
    wrote:=true;
  exception when others then null; end;
  r := r || format('D3 READY-without-hash/size/dims-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media set status='FINALISING' where id=m_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('D4 READY->FINALISING-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ E. PROVENANCE IMMUTABILITY ══════════════
  wrote:=false;
  begin update public.property_media set inspection_room_id=ir_priv where id=m_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E1 READY-cannot-be-RE-PARENTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media set sha256=repeat('b',64) where id=m_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E2 READY-hash-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media set room_scope_snapshot='PRIVATE' where id=m_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E3 READY-privacy-snapshot-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media set original_object_path='p/other.jpg' where id=m_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E4 READY-object-path-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media set server_received_at=now()+interval '1 day' where id=m_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E5 READY-receipt-time-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Immutability must NOT have made erasure impossible.
  update public.property_media set status='PURGE_REQUESTED' where id=m_shared;
  update public.property_media set status='PURGED', purged_at=now() where id=m_shared;
  r := r || 'E6 purge-path-still-reachable=PASS; ';

  -- Derivative columns stay writable — they are regenerable, not evidence.
  update public.property_media set derivative_status='FAILED' where id=m_priv;
  r := r || 'E7 derivative-status-remains-writable=PASS; ';

  -- ══════════════ F. RUNTIME RLS ══════════════
  set local role authenticated;

  -- Uploader reads own media (positive control: proves denials below are scoped).
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_media where id=m_priv;
  r := r || format('F1 uploader-reads-own(control)=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  -- Housemate cannot read it — Phase 1 is uploader-only, for SHARED too.
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_media where id=m_priv;
  r := r || format('F2 housemate-cannot-read-private=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_media;
  r := r || format('F3 housemate-reads-NO-media-at-all=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  -- ...but the housemate can still see the inspection (0029), so F2/F3 are
  -- media-scoped denials rather than a blanket loss of access.
  select count(*) into n from public.property_inspections where id=insp;
  r := r || format('F4 housemate-still-reads-inspection(control)=%s; ',
    case when n=1 then 'PASS' else 'FAIL' end);

  -- Direct writes are server-only.
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'p/f5.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-f5-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('F5 client-cannot-INSERT-media=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media set status='QUARANTINED' where id=m_priv; wrote:=true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.property_media where id=m_priv and status='QUARANTINED';
    r := r || format('F6 client-cannot-UPDATE-media=%s; ', case when n=0 then 'PASS(0rows)' else 'FAIL' end);
  else r := r || 'F6 client-cannot-UPDATE-media=PASS; '; end if;

  wrote:=false;
  begin delete from public.property_media where id=m_priv; wrote:=true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.property_media where id=m_priv;
    r := r || format('F7 client-cannot-DELETE-media=%s', case when n=1 then 'PASS(0rows)' else 'FAIL' end);
  else r := r || 'F7 client-cannot-DELETE-media=PASS'; end if;

  reset role;

  raise exception 'SENTINEL|%', r;
end $$;
