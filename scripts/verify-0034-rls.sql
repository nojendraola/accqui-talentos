-- verify-0034-rls.sql — runtime checks for derivative access narrowing.
--
-- RUN THIS AFTER APPLYING 0034.
--
-- ── HOW TO RUN IT SAFELY ───────────────────────────────────────────────────
-- One `do $$ … $$` block ending in a deliberate `raise exception 'SENTINEL|…'`.
-- That is not a failure — it is how the results come back AND how the rollback is
-- guaranteed under every client, including API/MCP wrappers that autocommit and
-- would ignore a top-level `rollback;`. Nothing is left behind.
--
-- POSITIVE CONTROLS are included deliberately: without them a missing GRANT
-- produces zero rows everywhere and looks exactly like RLS working.
--
-- ── WHAT THIS FILE CAN AND CANNOT PROVE ───────────────────────────────────
-- It proves the DATABASE half: that an authenticated uploader sees a READY
-- POSTER row and does not see an ANALYSIS_VIDEO row, a non-READY poster, or
-- anyone else's derivative, and that no browser role may write one.
--
-- It CANNOT prove the other half. The PHOTO analysis derivative is a COLUMN on
-- `property_media` (`analysis_object_path`), and Postgres has no column-level
-- RLS, so no policy can hide it from a row the uploader may read. That
-- restriction lives in the server capability layer and is covered by
-- tests/unit/derivative-access.test.ts. A pass here is NOT proof that the photo
-- analysis image is unreachable.
--
-- It also proves nothing about Storage bytes, which are outside Postgres.

do $$
declare
  ua uuid; ub uuid; pa uuid; t1 uuid;
  o_a uuid; o_b uuid; insp uuid; p_a uuid; rm uuid; ir uuid; att uuid; sess uuid;
  m_video uuid;
  d_poster uuid; d_analysis uuid; d_super uuid;
  n int; r text := ''; wrote bool;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  -- ══════════════ GRANT POSITIVE CONTROLS ══════════════
  r := r || format('GRANTctl deriv_sel=%s media_sel=%s | ',
    has_table_privilege('authenticated','public.property_media_derivatives','SELECT'),
    has_table_privilege('authenticated','public.property_media','SELECT'));

  -- ══════════════ FIXTURES ══════════════
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('34 Derivative Way','34 Derivative Way','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t1;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ua,t1,'ACTIVE',true,current_date-30,'SELF_CREATED') returning id into o_a;
  -- A housemate on the SAME property: the uploader-only rule must still exclude them.
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,t1,'ACTIVE',false,current_date-30,'INVITATION') returning id into o_b;

  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'kitchen','Kitchen','SHARED') returning id into rm;

  select public.create_property_inspection(pa,o_a,now(),now()+interval '14 days') into insp;
  update public.property_inspections set status='IN_PROGRESS', started_at=now() where id=insp;
  select id into p_a from public.inspection_participants
   where inspection_id=insp and property_occupancy_id=o_a;
  select id into ir from public.inspection_rooms
   where inspection_id=insp and property_room_id=rm;

  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_a,o_a,att,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess;

  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir,rm,p_a,o_a,sess,'VIDEO','ACCQUI_LIVE_VIDEO','d/v.webm',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'D-0034-1')
  returning id into m_video;
  update public.property_media set status='UPLOADED' where id=m_video;
  update public.property_media set status='FINALISING' where id=m_video;
  update public.property_media
     set status='READY', mime_type='video/webm', size_bytes=79117, width=320, height=240,
         sha256=repeat('a',64), server_received_at=now(), finalised_at=now(),
         duration_ms=5500, container='webm', video_codec='vp8', storage_provider='SUPABASE'
   where id=m_video;

  -- Three derivatives: a READY poster, a READY analysis video, a SUPERSEDED poster.
  insert into public.property_media_derivatives
    (media_id,derivative_type,processing_contract_version,storage_provider,
     object_path,mime_type,size_bytes,sha256,width,height,duration_ms,status,ready_at)
  values (m_video,'POSTER',1,'SUPABASE','d/poster-v1.webp','image/webp',3316,repeat('c',64),320,240,null,'READY',now())
  returning id into d_poster;
  insert into public.property_media_derivatives
    (media_id,derivative_type,processing_contract_version,storage_provider,
     object_path,mime_type,size_bytes,sha256,width,height,duration_ms,status,ready_at)
  values (m_video,'ANALYSIS_VIDEO',1,'SUPABASE','d/analysis-v1.mp4','video/mp4',19834,repeat('d',64),320,240,5500,'READY',now())
  returning id into d_analysis;
  insert into public.property_media_derivatives
    (media_id,derivative_type,processing_contract_version,storage_provider,
     object_path,mime_type,size_bytes,sha256,width,height,duration_ms,status,ready_at)
  values (m_video,'POSTER',2,'SUPABASE','d/poster-v2.webp','image/webp',3000,repeat('e',64),320,240,null,'SUPERSEDED',now())
  returning id into d_super;

  r := r || format('F1 fixtures-created=%s; ',
    case when d_poster is not null and d_analysis is not null and d_super is not null
         then 'PASS' else 'FAIL' end);

  -- ══════════════ P. POLICY SHAPE ══════════════
  select count(*) into n from pg_policies
   where schemaname='public' and tablename='property_media_derivatives';
  r := r || format('P1 exactly-one-derivative-policy=%s(%s); ',
    case when n=1 then 'PASS' else 'FAIL' end, n);

  select count(*) into n from pg_policy
   where polrelid='public.property_media_derivatives'::regclass and polcmd <> 'r';
  r := r || format('P2 no-write-policies=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  select count(*) into n from pg_policy where polrelid='storage.objects'::regclass;
  r := r || format('P3 storage-policies-untouched=%s(%s); ',
    case when n=13 then 'PASS' else 'FAIL' end, n);

  -- ══════════════ R. RUNTIME RLS ══════════════
  set local role authenticated;

  -- The uploader.
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);

  select count(*) into n from public.property_media_derivatives where id=d_poster;
  r := r || format('R1 uploader-reads-READY-POSTER=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  select count(*) into n from public.property_media where id=m_video;
  r := r || format('R2 uploader-still-reads-original(control)=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  -- THE POINT OF THIS MIGRATION.
  select count(*) into n from public.property_media_derivatives where id=d_analysis;
  r := r || format('R3 uploader-CANNOT-read-ANALYSIS_VIDEO=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  select count(*) into n from public.property_media_derivatives where id=d_super;
  r := r || format('R4 SUPERSEDED-poster-not-readable=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  select count(*) into n from public.property_media_derivatives;
  r := r || format('R5 uploader-sees-exactly-one-derivative=%s(%s); ',
    case when n=1 then 'PASS' else 'FAIL' end, n);

  -- The housemate. Raw evidence is uploader-only, so a derivative of it must be too.
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_media_derivatives;
  r := r || format('R6 housemate-reads-NO-derivatives=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_occupancies where property_id=pa;
  r := r || format('R7 housemate-still-reads-occupancies(control)=%s; ',
    case when n>0 then 'PASS' else 'FAIL' end);

  -- ══════════════ W. NO BROWSER WRITES ══════════════
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);

  wrote:=false;
  begin
    insert into public.property_media_derivatives
      (media_id,derivative_type,processing_contract_version,storage_provider,
       object_path,mime_type,size_bytes,sha256,status)
    values (m_video,'POSTER',9,'SUPABASE','d/client.webp','image/webp',10,repeat('9',64),'READY');
    wrote:=true;
  exception when others then null; end;
  r := r || format('W1 client-cannot-INSERT=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  update public.property_media_derivatives set size_bytes=1 where id=d_poster;
  get diagnostics n = row_count;
  r := r || format('W2 client-cannot-UPDATE=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  delete from public.property_media_derivatives where id=d_poster;
  get diagnostics n = row_count;
  r := r || format('W3 client-cannot-DELETE=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  -- Load-bearing: left as `authenticated`, the rollback would run as the wrong
  -- role and the sentinel could be misread.
  reset role;

  -- Service role is NOT represented as RLS. It BYPASSES policies entirely, so
  -- "the dispatcher can still read ANALYSIS_VIDEO" is a property of the service
  -- role, not something this file can or should assert. Confirmed here only as
  -- the plain fact that the row still exists after the browser could not see it.
  select count(*) into n from public.property_media_derivatives where id=d_analysis;
  r := r || format('S1 ANALYSIS_VIDEO-row-exists-for-service-role=%s; ',
    case when n=1 then 'PASS' else 'FAIL' end);

  raise exception 'SENTINEL|%', r;
end $$;

-- ── EXPECTED ───────────────────────────────────────────────────────────────
-- GRANTctl deriv_sel=t media_sel=t   (controls, not results)
--
-- 15 assertions, all PASS:
--   F1                      (1)
--   P1 P2 P3                (3)
--   R1 R2 R3 R4 R5 R6 R7    (7)
--   W1 W2 W3                (3)
--   S1                      (1)
--
-- If GRANTctl deriv_sel=f, R3/R4/R6 are meaningless — a revoked GRANT and a
-- narrowed policy produce identical zero-row results.
