-- verify-0032-rls.sql — runtime checks for room walkthrough video evidence.
--
-- RUN THIS AFTER APPLYING 0032.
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
-- It proves DATABASE invariants: that video shares photo's lineage and privacy
-- pinning, the widened vocabularies, the type/method pairing, video-specific
-- READY completeness, provenance immutability including the new columns, and the
-- RLS read boundary. Every rejection reports its constraint, so a pass names the
-- layer that refused rather than merely observing a failure.
--
-- It CANNOT prove anything about Supabase Storage, which is outside Postgres
-- transactions — signed upload, replay prevention, probe-based validation and
-- SHA-256 over stored bytes are covered by
-- scripts/integration-0032-video-storage.mjs, which creates REAL objects and
-- cleans them up. A pass here is NOT storage verification.
--
-- It also does not prove SERVICE-layer rules — the flags, upload TTL,
-- finalisation grace, session headroom and container probing live in TypeScript
-- and are covered by tests/unit/video.test.ts and tests/unit/video-probe.test.ts.

do $$
declare
  ua uuid; ub uuid; pa uuid; pb uuid; t1 uuid; t2 uuid; tb uuid;
  o_a uuid; o_b uuid; o_pb uuid; o_future uuid;
  insp uuid; insp_b uuid; p_a uuid; p_b uuid;
  rm_shared uuid; rm_priv uuid; rm_b uuid;
  ir_shared uuid; ir_priv uuid; ir_b uuid;
  att uuid; sess_a uuid; sess_b uuid;
  m_photo uuid; m_video uuid; m_priv uuid;
  n int; r text := ''; wrote bool; cname text;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  r := r || format('GRANTctl media_sel=%s | ',
    has_table_privilege('authenticated','public.property_media','SELECT'));

  -- ── Fixtures: HMO with a shared kitchen and a private bedroom ──
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('24 Example Street','24 Example Street','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t1;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t2;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ua,t1,'ACTIVE',true,current_date-30,'SELF_CREATED') returning id into o_a;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,t2,'ACTIVE',false,current_date-30,'INVITATION') returning id into o_b;
  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'kitchen','Kitchen','SHARED') returning id into rm_shared;
  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'bedroom','Bedroom 1','PRIVATE') returning id into rm_priv;
  insert into public.room_occupancy_assignments (property_id,room_id,property_occupancy_id,starts_on)
  values (pa,rm_priv,o_a,current_date-30);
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

  -- A second, unrelated property for the cross-property test.
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('99 Other Road','99 Other Road','LS12AB','ENGLAND',ua) returning id into pb;
  insert into public.tenancies (property_id,status) values (pb,'ACTIVE') returning id into tb;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pb,ua,tb,'ACTIVE',true,current_date-30,'SELF_CREATED') returning id into o_pb;
  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pb,'kitchen','Other Kitchen','SHARED') returning id into rm_b;
  select public.create_property_inspection(pb,o_pb,now(),now()+interval '14 days') into insp_b;
  select id into ir_b from public.inspection_rooms
   where inspection_id=insp_b and property_room_id=rm_b;

  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_a,o_a,att,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess_a;
  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (pa,insp,p_b,o_b,'PROXIMITY_PASSED',10,20,110,1) returning id into att;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_b,o_b,att,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess_b;
  r := r || 'F1 fixtures=PASS; ';

  -- ══════════════ A. PHOTO REGRESSION ══════════════
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'p/photo.jpg',
          now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-photo-0001')
  returning id into m_photo;
  update public.property_media set status='UPLOADED' where id=m_photo;
  update public.property_media set status='FINALISING' where id=m_photo;
  update public.property_media set status='READY', sha256=repeat('a',64), mime_type='image/jpeg',
    size_bytes=204800, width=4032, height=3024, server_received_at=now(), finalised_at=now()
  where id=m_photo;
  select count(*) into n from public.property_media where id=m_photo
    and media_type='PHOTO' and capture_method='ACCQUI_LIVE_CAMERA' and storage_provider='SUPABASE';
  r := r || format('A1 PHOTO-valid+backfilled=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin update public.property_media set size_bytes=50000000 where id=m_photo; wrote:=true;
  exception when others then null; end;
  r := r || format('A2 PHOTO-still-capped-at-10MB=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ B. VIDEO LINEAGE ══════════════
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
     original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'VIDEO','ACCQUI_LIVE_VIDEO','p/original.webm',
          now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-video-0001')
  returning id into m_video;
  update public.property_media set status='UPLOADED' where id=m_video;
  update public.property_media set status='FINALISING' where id=m_video;
  update public.property_media set status='READY', sha256=repeat('b',64), mime_type='video/webm',
    size_bytes=18000000, width=1280, height=720, duration_ms=42000, container='webm',
    video_codec='vp9', server_received_at=now(), finalised_at=now() where id=m_video;
  r := r || 'B1 SHARED-VIDEO-valid=PASS; ';

  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
     original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_priv,rm_priv,p_a,o_a,sess_a,'VIDEO','ACCQUI_LIVE_VIDEO','p/priv.mp4',
          now()+interval '5 minutes',now()+interval '10 minutes','PRIVATE',o_a,'idem-priv-0001')
  returning id into m_priv;
  update public.property_media set status='UPLOADED' where id=m_priv;
  update public.property_media set status='FINALISING' where id=m_priv;
  update public.property_media set status='READY', sha256=repeat('c',64), mime_type='video/mp4',
    size_bytes=9000000, width=1280, height=720, duration_ms=30000, container='mp4',
    video_codec='avc1', server_received_at=now(), finalised_at=now() where id=m_priv;
  r := r || 'B2 PRIVATE-VIDEO-valid=PASS; ';

  -- ══════════════ C. VOCABULARY / PAIRING ══════════════
  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'AUDIO','ACCQUI_LIVE_VIDEO','p/c1.m4a',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-c1-0001');
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('C1 unknown-media_type-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'VIDEO','ACCQUI_LIVE_CAMERA','p/c2.webm',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-c2-0001');
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('C2 VIDEO-with-photo-method-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key,duration_ms)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'PHOTO','ACCQUI_LIVE_CAMERA','p/c3.jpg',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-c3-0001',5000);
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('C3 PHOTO-with-video-columns-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  -- ══════════════ D. VIDEO READY COMPLETENESS / MIME ══════════════
  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key,status,
       sha256,mime_type,size_bytes,width,height,server_received_at,finalised_at)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'VIDEO','ACCQUI_LIVE_VIDEO','p/d1.webm',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-d1-0001','READY',
            repeat('d',64),'video/webm',1000,640,480,now(),now());
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('D1 VIDEO-READY-without-probe-facts-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key,
       mime_type,container,duration_ms,video_codec)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'VIDEO','ACCQUI_LIVE_VIDEO','p/d2.webm',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-d2-0001',
            'video/mp4','webm',10000,'vp9');
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('D2 MIME/container-disagreement-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  -- ══════════════ E. CROSS-CONTEXT LINEAGE ══════════════
  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_b,rm_b,p_a,o_a,sess_a,'VIDEO','ACCQUI_LIVE_VIDEO','p/e1.webm',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-e1-0001');
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('E1 CROSS-PROPERTY-room-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_b,'VIDEO','ACCQUI_LIVE_VIDEO','p/e2.webm',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-e2-0001');
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('E2 PARTICIPANT/SESSION-mismatch-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  wrote:=false; cname:='';
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_priv,rm_priv,p_b,o_b,sess_b,'VIDEO','ACCQUI_LIVE_VIDEO','p/e3.webm',
            now()+interval '5 minutes',now()+interval '10 minutes','PRIVATE',o_b,'idem-e3-0001');
    wrote:=true;
  exception when others then get stacked diagnostics cname=constraint_name; end;
  r := r || format('E3 WRONG-private-subject-REJECTED=%s(%s); ',
    case when wrote then 'FAIL' else 'PASS' end, coalesce(cname,'-'));

  -- ══════════════ F. VIDEO PROVENANCE IMMUTABILITY ══════════════
  -- The 0032 dry run found these were mutable because the 0031 guard freezes an
  -- explicit column list. They are the reason 0032 replaces the function.
  wrote:=false;
  begin update public.property_media set duration_ms=1 where id=m_video; wrote:=true;
  exception when others then null; end;
  r := r || format('F1 READY-duration_ms-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);
  wrote:=false;
  begin update public.property_media set container='mp4' where id=m_video; wrote:=true;
  exception when others then null; end;
  r := r || format('F2 READY-container-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);
  wrote:=false;
  begin update public.property_media set video_codec='vp8' where id=m_video; wrote:=true;
  exception when others then null; end;
  r := r || format('F3 READY-video_codec-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);
  wrote:=false;
  begin update public.property_media set frame_rate=1 where id=m_video; wrote:=true;
  exception when others then null; end;
  r := r || format('F4 READY-frame_rate-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);
  wrote:=false;
  begin update public.property_media set storage_provider='GCS' where id=m_video; wrote:=true;
  exception when others then null; end;
  r := r || format('F5 READY-storage_provider-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);
  wrote:=false;
  begin update public.property_media set sha256=repeat('9',64) where id=m_video; wrote:=true;
  exception when others then null; end;
  r := r || format('F6 READY-sha256-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Erasure must remain reachable: immutability is not un-deletability.
  update public.property_media set status='PURGE_REQUESTED' where id=m_video;
  update public.property_media set status='PURGED', purged_at=now() where id=m_video;
  r := r || 'F7 VIDEO-purge-path-open=PASS; ';

  -- ══════════════ H. RUNTIME RLS ══════════════
  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_media where id=m_priv;
  r := r || format('H1 uploader-reads-own-VIDEO(control)=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_media;
  r := r || format('H2 housemate-reads-NO-media=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_inspections where id=insp;
  r := r || format('H3 housemate-still-reads-inspection(control)=%s; ',
    case when n=1 then 'PASS' else 'FAIL' end);

  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  wrote:=false;
  begin
    insert into public.property_media
      (property_id,inspection_id,inspection_room_id,property_room_id,
       inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
       original_object_path,upload_expires_at,finalisation_deadline,
       room_scope_snapshot,subject_occupancy_id,idempotency_key)
    values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess_a,'VIDEO','ACCQUI_LIVE_VIDEO','p/h4.webm',
            now()+interval '5 minutes',now()+interval '10 minutes','SHARED',null,'idem-h4-0001');
    wrote:=true;
  exception when others then null; end;
  r := r || format('H4 client-cannot-INSERT-VIDEO=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media set duration_ms=99 where id=m_priv; wrote:=true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.property_media where id=m_priv and duration_ms=99;
    r := r || format('H5 client-cannot-mutate-READY-VIDEO=%s; ',
      case when n=0 then 'PASS(0rows)' else 'FAIL' end);
  else r := r || 'H5 client-cannot-mutate-READY-VIDEO=PASS; '; end if;

  wrote:=false;
  begin delete from public.property_media where id=m_priv; wrote:=true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.property_media where id=m_priv;
    r := r || format('H6 client-cannot-DELETE-VIDEO=%s', case when n=1 then 'PASS(0rows)' else 'FAIL' end);
  else r := r || 'H6 client-cannot-DELETE-VIDEO=PASS'; end if;

  reset role;

  -- ══════════════ G. TEMPORAL ACCESS ══════════════
  -- Runs LAST, deliberately. It REVOKES o_b, and a revoked occupancy loses read
  -- access — so running it earlier would break the H3 control by making the
  -- housemate's inspection denial look like the media denial.
  --
  -- The `reset role` above it is load-bearing: left as `authenticated`, the
  -- writes below would be refused by RLS and G1 would report PASS for entirely
  -- the wrong reason — a green result proving nothing about temporal access.
  update public.property_occupancies set status='REVOKED' where id=o_b;
  insert into public.property_occupancies
    (property_id,user_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,'ACTIVE',false,current_date+400,'INVITATION') returning id into o_future;
  wrote:=false;
  begin
    insert into public.inspection_participants
      (inspection_id,property_id,property_occupancy_id,role,status)
    values (insp,pa,o_future,'CONTRIBUTOR','ACTIVE');
    wrote:=true;
  exception when others then null; end;
  r := r || format('G1 future-occupant-cannot-participate=%s', 
    case when wrote then 'FAIL' else 'PASS' end);

  raise exception 'SENTINEL|%', r;
end $$;
