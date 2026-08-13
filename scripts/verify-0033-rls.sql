-- verify-0033-rls.sql — runtime checks for deterministic media processing.
--
-- RUN THIS AFTER APPLYING 0033.
--
-- ── HOW TO RUN IT SAFELY ───────────────────────────────────────────────────
-- The whole body is ONE `do $$ ... $$` block ending in a deliberate
-- `raise exception 'SENTINEL|<results>'`. That is not a failure — it is how the
-- results come back AND how the rollback is guaranteed under every client,
-- including API/MCP wrappers that autocommit and would ignore a top-level
-- `rollback;`. Nothing is left behind.
--
-- POSITIVE CONTROLS are included deliberately: without them a missing GRANT
-- produces zero rows everywhere and looks exactly like RLS working. A zero-row
-- result only means "RLS refused" if the same role can read something else.
--
-- ── WHAT THIS FILE CAN AND CANNOT PROVE ───────────────────────────────────
-- It proves DATABASE invariants: that a job may only target a READY VIDEO, that
-- the transition graph holds, that job identity is immutable, that the callback
-- token hash must be canonical, that derivative shape rules hold, and — the
-- point of the file — that the JOBS table is unreachable from the browser under
-- every identity while derivatives remain readable to the uploader alone.
--
-- It CANNOT prove anything about Cloud Run, Google IAM, Supabase Storage, or the
-- callback route's token comparison. Those are proven by the live pipeline run
-- against the real private service, and by tests/unit/media-processing.test.ts
-- and tests/unit/media-worker-validate.test.ts. A pass here is NOT a proof that
-- the worker is authenticated.

do $$
declare
  ua uuid; ub uuid; pa uuid; t1 uuid;
  o_a uuid; insp uuid; p_a uuid; rm uuid; ir uuid; att uuid; sess uuid;
  m_video uuid; m_photo uuid; m_pending uuid; m_quar uuid; m_purged uuid;
  job uuid; job2 uuid; deriv uuid;
  n int; r text := ''; wrote bool;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  -- ══════════════ GRANT POSITIVE CONTROLS ══════════════
  -- If these are false, every zero-row result below is a missing GRANT, not RLS.
  r := r || format('GRANTctl jobs_sel=%s deriv_sel=%s media_sel=%s | ',
    has_table_privilege('authenticated','public.property_media_processing_jobs','SELECT'),
    has_table_privilege('authenticated','public.property_media_derivatives','SELECT'),
    has_table_privilege('authenticated','public.property_media','SELECT'));

  -- ══════════════ FIXTURES ══════════════
  -- Built exactly the way verify-0032-rls.sql builds them: the inspection comes
  -- from create_property_inspection(), which also creates the participant row
  -- and snapshots inspection_rooms. Hand-inserting those would test a shape the
  -- product never produces.
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('31 Processing Way','31 Processing Way','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t1;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ua,t1,'ACTIVE',true,current_date-30,'SELF_CREATED') returning id into o_a;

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

  -- A READY video, a READY photo, and a video still uploading.
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir,rm,p_a,o_a,sess,'VIDEO','ACCQUI_LIVE_VIDEO','p/v.webm',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'V-0033-1')
  returning id into m_video;
  update public.property_media set status='UPLOADED' where id=m_video;
  update public.property_media set status='FINALISING' where id=m_video;
  update public.property_media
     set status='READY', mime_type='video/webm', size_bytes=79117, width=320, height=240,
         sha256=repeat('a',64), server_received_at=now(), finalised_at=now(),
         duration_ms=5500, container='webm', video_codec='vp8', storage_provider='SUPABASE'
   where id=m_video;

  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir,rm,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA','p/a.jpg',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'P-0033-1')
  returning id into m_photo;
  update public.property_media set status='UPLOADED' where id=m_photo;
  update public.property_media set status='FINALISING' where id=m_photo;
  update public.property_media
     set status='READY', mime_type='image/jpeg', size_bytes=1000, width=100, height=100,
         sha256=repeat('b',64), server_received_at=now(), finalised_at=now(),
         storage_provider='SUPABASE'
   where id=m_photo;

  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir,rm,p_a,o_a,sess,'VIDEO','ACCQUI_LIVE_VIDEO','p/v2.webm',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'V-0033-2')
  returning id into m_pending;

  -- A QUARANTINED video and a PURGED one. Both are READY-shaped bytes the
  -- product has decided not to stand behind; handing either to a worker would
  -- mint a signed link to footage that should no longer be read.
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir,rm,p_a,o_a,sess,'VIDEO','ACCQUI_LIVE_VIDEO','p/v3.webm',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'V-0033-3')
  returning id into m_quar;
  update public.property_media set status='QUARANTINED', quarantined_at=now() where id=m_quar;

  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir,rm,p_a,o_a,sess,'VIDEO','ACCQUI_LIVE_VIDEO','p/v4.webm',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'V-0033-4')
  returning id into m_purged;
  update public.property_media set status='UPLOADED' where id=m_purged;
  update public.property_media set status='FINALISING' where id=m_purged;
  update public.property_media
     set status='READY', mime_type='video/webm', size_bytes=1000, width=320, height=240,
         sha256=repeat('e',64), server_received_at=now(), finalised_at=now(),
         duration_ms=1000, container='webm', video_codec='vp8', storage_provider='SUPABASE'
   where id=m_purged;
  update public.property_media set status='PURGE_REQUESTED' where id=m_purged;
  update public.property_media set status='PURGED', purged_at=now() where id=m_purged;

  -- ══════════════ J. JOB TARGET RULES ══════════════
  wrote:=false;
  begin
    insert into public.property_media_processing_jobs (media_id,processing_contract_version)
    values (m_photo,1); wrote:=true;
  exception when others then null; end;
  r := r || format('J1 photo-cannot-have-a-job=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_processing_jobs (media_id,processing_contract_version)
    values (m_pending,1); wrote:=true;
  exception when others then null; end;
  r := r || format('J2 PENDING-video-cannot-have-a-job=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_processing_jobs (media_id,processing_contract_version)
    values (m_quar,1); wrote:=true;
  exception when others then null; end;
  r := r || format('J2b QUARANTINED-video-cannot-have-a-job=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_processing_jobs (media_id,processing_contract_version)
    values (m_purged,1); wrote:=true;
  exception when others then null; end;
  r := r || format('J2c PURGED-video-cannot-have-a-job=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_processing_jobs (media_id,processing_contract_version)
    values (gen_random_uuid(),1); wrote:=true;
  exception when others then null; end;
  r := r || format('J2d unknown-media-cannot-have-a-job=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  insert into public.property_media_processing_jobs (media_id,processing_contract_version)
  values (m_video,1) returning id into job;
  r := r || format('J3 READY-video-accepts-a-job=%s; ', case when job is not null then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin
    insert into public.property_media_processing_jobs (media_id,processing_contract_version)
    values (m_video,1); wrote:=true;
  exception when unique_violation then null; when others then null; end;
  r := r || format('J4 enqueue-is-idempotent=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ K. TRANSITIONS AND IMMUTABILITY ══════════════
  update public.property_media_processing_jobs
     set status='DISPATCHED', dispatched_at=now()
   where id=job and status='QUEUED' and (next_attempt_at is null or next_attempt_at <= now());
  get diagnostics n = row_count;
  r := r || format('K1 claim-QUEUED-with-null-next_attempt=%s; ',
    case when n=1 then 'PASS' else 'FAIL('||n||')' end);

  update public.property_media_processing_jobs set status='DISPATCHED' where id=job and status='QUEUED';
  get diagnostics n = row_count;
  r := r || format('K2 second-dispatcher-claims-nothing=%s; ',
    case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  update public.property_media_processing_jobs set status='PROCESSING', started_at=now() where id=job;
  update public.property_media_processing_jobs set status='SUCCEEDED', finished_at=now() where id=job;
  wrote:=false;
  begin update public.property_media_processing_jobs set status='FAILED' where id=job; wrote:=true;
  exception when others then null; end;
  r := r || format('K3 SUCCEEDED-is-terminal=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media_processing_jobs set media_id=m_pending where id=job; wrote:=true;
  exception when others then null; end;
  r := r || format('K4 job-identity-immutable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  insert into public.property_media_processing_jobs (media_id,processing_contract_version,status,finished_at)
  values (m_video,2,'FAILED',now()) returning id into job2;
  wrote:=false;
  begin update public.property_media_processing_jobs set status='DISPATCHED', finished_at=null where id=job2; wrote:=true;
  exception when others then null; end;
  r := r || format('K5 FAILED-not-directly-dispatchable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_media_processing_jobs set callback_token_hash='nope' where id=job2; wrote:=true;
  exception when others then null; end;
  r := r || format('K6 token-hash-must-be-canonical=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ D. DERIVATIVE RULES ══════════════
  insert into public.property_media_derivatives
    (media_id,derivative_type,processing_contract_version,
     storage_provider,object_path,mime_type,size_bytes,sha256,width,height,duration_ms)
  values (m_video,'POSTER',1,'SUPABASE','p/poster-v1.webp','image/webp',3316,repeat('c',64),320,240,null)
  returning id into deriv;
  r := r || format('D1 poster-derivative-accepted=%s; ', case when deriv is not null then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin
    insert into public.property_media_derivatives
      (media_id,derivative_type,processing_contract_version,
       storage_provider,object_path,mime_type,size_bytes,sha256)
    values (m_video,'POSTER',1,'SUPABASE','p/poster-dup.webp','image/webp',10,repeat('d',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('D2 one-derivative-per-type-and-contract=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_derivatives
      (media_id,derivative_type,processing_contract_version,
       storage_provider,object_path,mime_type,size_bytes,sha256)
    values (m_video,'POSTER',2,'SUPABASE','p/poster-v1.webp','image/webp',10,repeat('e',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('D3 object-path-is-globally-unique=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_derivatives
      (media_id,derivative_type,processing_contract_version,
       storage_provider,object_path,mime_type,size_bytes,sha256)
    values (m_video,'ANALYSIS_VIDEO',1,'SUPABASE','p/a-v1.mp4','image/webp',10,repeat('f',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('D4 type-and-mime-must-agree=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_derivatives
      (media_id,derivative_type,processing_contract_version,
       storage_provider,object_path,mime_type,size_bytes,sha256)
    values (m_video,'TRANSCRIPT',1,'SUPABASE','p/t.txt','text/plain',10,repeat('a',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('D5 unknown-derivative-type-refused=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_media_derivatives
      (media_id,derivative_type,processing_contract_version,
       storage_provider,object_path,mime_type,size_bytes,sha256)
    values (m_video,'ANALYSIS_VIDEO',1,'SUPABASE','p/a2.mp4','video/mp4',10,'not-a-sha256');
    wrote:=true;
  exception when others then null; end;
  r := r || format('D6 derivative-sha256-must-be-canonical=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ R. RUNTIME RLS ══════════════
  set local role authenticated;

  -- The uploader. Jobs are operational infrastructure, not evidence, and the
  -- browser has no business reading them — not even its own.
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_media_processing_jobs;
  r := r || format('R1 uploader-reads-NO-jobs=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  select count(*) into n from public.property_media where id=m_video;
  r := r || format('R2 uploader-still-reads-own-media(control)=%s; ',
    case when n=1 then 'PASS' else 'FAIL' end);

  select count(*) into n from public.property_media_derivatives where media_id=m_video;
  r := r || format('R3 uploader-reads-own-derivatives=%s; ', case when n=1 then 'PASS' else 'FAIL('||n||')' end);

  -- A stranger sees neither.
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_media_derivatives;
  r := r || format('R4 stranger-reads-NO-derivatives=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_media_processing_jobs;
  r := r || format('R5 stranger-reads-NO-jobs=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  -- The client may never write either table: derivatives are committed by the
  -- callback on the service role, after it has re-derived the hash itself.
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  wrote:=false;
  begin
    insert into public.property_media_derivatives
      (media_id,derivative_type,processing_contract_version,
       storage_provider,object_path,mime_type,size_bytes,sha256)
    values (m_video,'ANALYSIS_VIDEO',1,'SUPABASE','p/client.mp4','video/mp4',10,repeat('9',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('R6 client-cannot-INSERT-a-derivative=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin delete from public.property_media_derivatives where id=deriv; wrote:=true;
  exception when others then null; end;
  select count(*) into n from public.property_media_derivatives where id=deriv;
  r := r || format('R7 client-cannot-DELETE-a-derivative=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin
    insert into public.property_media_processing_jobs (media_id,processing_contract_version)
    values (m_pending,1); wrote:=true;
  exception when others then null; end;
  r := r || format('R8 client-cannot-INSERT-a-job=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Load-bearing: left as `authenticated`, the rollback below would run as the
  -- wrong role and the sentinel could be misread.
  reset role;

  raise exception 'SENTINEL|%', r;
end $$;

-- ── EXPECTED ───────────────────────────────────────────────────────────────
-- GRANTctl jobs_sel=t deriv_sel=t media_sel=t   (controls, not results —
--   Postgres renders booleans as t/f through format('%s'))
--
-- 27 assertions, all PASS:
--   J1 J2 J2b J2c J2d J3 J4   (7)
--   K1 K2 K3 K4 K5 K6         (6)
--   D1 D2 D3 D4 D5 D6         (6)
--   R1 R2 R3 R4 R5 R6 R7 R8   (8)
--
-- If GRANTctl jobs_sel=false, R1/R5 are meaningless — a revoked GRANT and a
-- deny-all policy produce identical zero-row results, and only the control
-- distinguishes them.
