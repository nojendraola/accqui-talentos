-- verify-0036-rls.sql — runtime checks for the AI foundation.
--
-- RUN THIS AFTER APPLYING 0036.
--
-- One `do $$ … $$` block ending in a deliberate `raise exception 'SENTINEL|…'`.
-- That is the success path: it returns the results AND guarantees the rollback
-- under every client, including wrappers that autocommit.
--
-- POSITIVE CONTROLS included: without them a missing GRANT produces zero rows
-- everywhere and looks exactly like RLS working.
--
-- ── WHAT THIS PROVES AND WHAT IT DOES NOT ─────────────────────────────────
-- Proves DATABASE invariants: run/observation lineage and privacy coherence,
-- the transition guards, substance immutability, evidence lineage, the
-- one-finding-per-observation index, the AI-source coherence CHECK, and the
-- read boundary.
--
-- Proves NOTHING about the server actions — the flags, the provider, the
-- context builder, the fingerprint and the accept transaction are covered by
-- tests/unit/property-ai.test.ts and tests/integration/property-ai.test.ts.

do $$
declare
  ua uuid; ub uuid; pa uuid; t1 uuid; t2 uuid;
  o_a uuid; o_b uuid; insp uuid; p_a uuid; p_b uuid;
  rm_shared uuid; rm_priv uuid; ir_shared uuid; ir_priv uuid;
  att uuid; sess uuid; m_shared uuid; m_priv uuid;
  run_shared uuid; run_priv uuid;
  obs_shared uuid; obs_priv uuid;
  f_ai uuid; f_manual uuid;
  n int; r text := ''; wrote bool;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  r := r || format('GRANTctl runs_sel=%s obs_sel=%s obsmedia_sel=%s find_sel=%s | ',
    has_table_privilege('authenticated','public.property_ai_runs','SELECT'),
    has_table_privilege('authenticated','public.property_ai_observations','SELECT'),
    has_table_privilege('authenticated','public.property_ai_observation_media','SELECT'),
    has_table_privilege('authenticated','public.property_findings','SELECT'));

  -- ══════════════ T. STRUCTURE (parsed from the catalog) ══════════════
  select count(*) into n from pg_constraint
   where conrelid='public.property_ai_runs'::regclass and contype='f';
  r := r || format('T1 run-FK-count=%s(%s); ', case when n=7 then 'PASS' else 'FAIL' end, n);

  select count(*) into n from pg_constraint
   where conrelid='public.property_ai_runs'::regclass and contype='f'
     and confupdtype='a' and confdeltype='a';
  r := r || format('T2 run-FKs-NO-ACTION=%s(%s); ', case when n=7 then 'PASS' else 'FAIL' end, n);

  select count(*) into n from pg_policy
   where polrelid in ('public.property_ai_runs'::regclass,
                      'public.property_ai_observations'::regclass,
                      'public.property_ai_observation_media'::regclass)
     and polcmd <> 'r';
  r := r || format('T3 no-AI-write-policies=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  select count(*) into n from pg_policy where polrelid='public.property_ai_runs'::regclass;
  r := r || format('T4 runs-deny-all=%s(%s); ', case when n=0 then 'PASS' else 'FAIL' end, n);

  select count(*) into n from pg_policy where polrelid='public.property_ai_observation_media'::regclass;
  r := r || format('T5 observation-media-deny-all=%s(%s); ', case when n=0 then 'PASS' else 'FAIL' end, n);

  select count(*) into n from pg_policy where polrelid='storage.objects'::regclass;
  r := r || format('T6 storage-untouched=%s(%s); ', case when n=13 then 'PASS' else 'FAIL' end, n);

  -- ══════════════ FIXTURES ══════════════
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('36 AI Street','36 AI Street','LS61AA','ENGLAND',ua) returning id into pa;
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
  insert into public.inspection_participants (inspection_id,property_id,property_occupancy_id,role,status)
  values (insp,pa,o_b,'CONTRIBUTOR','ACTIVE') returning id into p_b;
  select id into ir_shared from public.inspection_rooms where inspection_id=insp and property_room_id=rm_shared;
  select id into ir_priv from public.inspection_rooms where inspection_id=insp and property_room_id=rm_priv;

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
  values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA','ai/s.jpg',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'AI-0036-S')
  returning id into m_shared;
  update public.property_media set status='UPLOADED' where id=m_shared;
  update public.property_media set status='FINALISING' where id=m_shared;
  update public.property_media set status='READY', mime_type='image/jpeg', size_bytes=1000,
    width=100, height=100, sha256=repeat('a',64), server_received_at=now(), finalised_at=now(),
    storage_provider='SUPABASE' where id=m_shared;

  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_priv,rm_priv,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA','ai/p.jpg',
          now()+interval '10 min',now()+interval '10 min','PRIVATE',o_a,'AI-0036-P')
  returning id into m_priv;
  update public.property_media set status='UPLOADED' where id=m_priv;
  update public.property_media set status='FINALISING' where id=m_priv;
  update public.property_media set status='READY', mime_type='image/jpeg', size_bytes=1000,
    width=100, height=100, sha256=repeat('b',64), server_received_at=now(), finalised_at=now(),
    storage_provider='SUPABASE' where id=m_priv;

  -- ══════════════ C. RUN COHERENCE ══════════════
  insert into public.property_ai_runs
    (property_id,inspection_id,inspection_room_id,requested_by_occupancy_id,
     requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
     provider,model,model_version,prompt_contract_version,taxonomy_version,
     context_contract_version,processing_contract_version,input_fingerprint)
  values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'mock','accqui-mock','mock-1',1,1,1,1,repeat('1',64))
  returning id into run_shared;
  r := r || format('C1 shared-run-accepted=%s; ', case when run_shared is not null then 'PASS' else 'FAIL' end);

  insert into public.property_ai_runs
    (property_id,inspection_id,inspection_room_id,requested_by_occupancy_id,
     requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
     provider,model,model_version,prompt_contract_version,taxonomy_version,
     context_contract_version,processing_contract_version,input_fingerprint)
  values (pa,insp,ir_priv,o_a,p_a,'PRIVATE',o_a,'mock','accqui-mock','mock-1',1,1,1,1,repeat('2',64))
  returning id into run_priv;
  r := r || format('C2 private-run-accepted=%s; ', case when run_priv is not null then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin
    insert into public.property_ai_runs
      (property_id,inspection_id,inspection_room_id,requested_by_occupancy_id,
       requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       provider,model,model_version,prompt_contract_version,taxonomy_version,
       context_contract_version,processing_contract_version,input_fingerprint)
    values (pa,insp,ir_priv,o_a,p_a,'PRIVATE',null,'mock','m','v',1,1,1,1,repeat('3',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('C3 PRIVATE-run-without-subject-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_ai_runs
      (property_id,inspection_id,inspection_room_id,requested_by_occupancy_id,
       requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       provider,model,model_version,prompt_contract_version,taxonomy_version,
       context_contract_version,processing_contract_version,input_fingerprint)
    values (pa,insp,ir_shared,o_b,p_a,'SHARED',null,'mock','m','v',1,1,1,1,repeat('4',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('C4 run-participant-must-match-occupancy=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_ai_runs
      (property_id,inspection_id,inspection_room_id,requested_by_occupancy_id,
       requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       provider,model,model_version,prompt_contract_version,taxonomy_version,
       context_contract_version,processing_contract_version,input_fingerprint)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'mock','m','v',1,1,1,1,repeat('1',64));
    wrote:=true;
  exception when unique_violation then null; when others then null; end;
  r := r || format('C5 duplicate-logical-run-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Two participants, same room, same fingerprint: legitimately two runs.
  insert into public.property_ai_runs
    (property_id,inspection_id,inspection_room_id,requested_by_occupancy_id,
     requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
     provider,model,model_version,prompt_contract_version,taxonomy_version,
     context_contract_version,processing_contract_version,input_fingerprint)
  values (pa,insp,ir_shared,o_b,p_b,'SHARED',null,'mock','accqui-mock','mock-1',1,1,1,1,repeat('1',64));
  r := r || 'C6 second-participant-gets-own-run=PASS; ';

  -- ══════════════ G. RUN GUARD ══════════════
  update public.property_ai_runs set status='RUNNING', started_at=now() where id=run_shared;
  update public.property_ai_runs set status='SUCCEEDED', finished_at=now() where id=run_shared;
  wrote:=false;
  begin update public.property_ai_runs set status='RUNNING' where id=run_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('G1 SUCCEEDED-is-terminal=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_ai_runs set input_fingerprint=repeat('9',64) where id=run_priv; wrote:=true;
  exception when others then null; end;
  r := r || format('G2 fingerprint-immutable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_ai_runs set status='FAILED', finished_at=now() where id=run_priv; wrote:=true;
  exception when others then null; end;
  r := r || format('G3 FAILED-needs-error-fields=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ O. OBSERVATIONS ══════════════
  insert into public.property_ai_observations
    (ai_run_id,requested_by_occupancy_id,inspection_room_id,room_scope_snapshot,subject_occupancy_id,
     category,description_ai,location_description,confidence_band,evidence_quality)
  values (run_shared,o_a,ir_shared,'SHARED',null,'WATER_STAIN_LIKE',
          'A brown mark above the sink','Upper left','MEDIUM','USABLE')
  returning id into obs_shared;
  r := r || format('O1 observation-accepted=%s; ', case when obs_shared is not null then 'PASS' else 'FAIL' end);

  insert into public.property_ai_observations
    (ai_run_id,requested_by_occupancy_id,inspection_room_id,room_scope_snapshot,subject_occupancy_id,
     category,description_ai,location_description,confidence_band,evidence_quality)
  values (run_priv,o_a,ir_priv,'PRIVATE',o_a,'MOULD_LIKE_MARKING',
          'Dark spotting near the ceiling',null,'LOW','LIMITED')
  returning id into obs_priv;
  r := r || 'O2 private-observation-accepted=PASS; ';

  wrote:=false;
  begin
    insert into public.property_ai_observations
      (ai_run_id,requested_by_occupancy_id,inspection_room_id,room_scope_snapshot,subject_occupancy_id,
       category,description_ai,confidence_band,evidence_quality)
    values (run_shared,o_a,ir_shared,'SHARED',null,'TOXIC_MOULD','x y z a b c d','LOW','USABLE');
    wrote:=true;
  exception when others then null; end;
  r := r || format('O3 category-outside-taxonomy-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    update public.property_ai_observations set description_ai='rewritten by someone' where id=obs_shared;
    wrote:=true;
  exception when others then null; end;
  r := r || format('O4 observation-substance-immutable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    update public.property_ai_observations set review_status='ACCEPTED' where id=obs_shared;
    wrote:=true;
  exception when others then null; end;
  r := r || format('O5 review-needs-reviewer-and-time=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_ai_observations
      (ai_run_id,requested_by_occupancy_id,inspection_room_id,room_scope_snapshot,subject_occupancy_id,
       category,description_ai,confidence_band,evidence_quality)
    values (run_shared,o_b,ir_shared,'SHARED',null,'OTHER_VISIBLE_CONCERN','wrong requester here','LOW','USABLE');
    wrote:=true;
  exception when others then null; end;
  r := r || format('O6 requester-cannot-disagree-with-run=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ E. OBSERVATION EVIDENCE ══════════════
  insert into public.property_ai_observation_media (observation_id,media_id)
  values (obs_shared,m_shared);
  r := r || 'E1 same-room-evidence-accepted=PASS; ';

  wrote:=false;
  begin insert into public.property_ai_observation_media (observation_id,media_id)
        values (obs_shared,m_priv); wrote:=true;
  exception when others then null; end;
  r := r || format('E2 cross-room-evidence-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin insert into public.property_ai_observation_media (observation_id,media_id)
        values (obs_shared,m_shared); wrote:=true;
  exception when unique_violation then null; when others then null; end;
  r := r || format('E3 duplicate-evidence-link-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ F. AI-ASSISTED FINDING ══════════════
  update public.property_ai_observations
     set review_status='ACCEPTED', reviewed_by_occupancy_id=o_a, reviewed_at=now()
   where id=obs_shared;

  insert into public.property_findings
    (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
     documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
     category,description,source,source_ai_observation_id,idempotency_key)
  values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'WATER_STAIN',
          'Brown staining above the sink','AI_ASSISTED',obs_shared,'ai-key-0001')
  returning id into f_ai;
  r := r || format('F1 AI_ASSISTED-finding-accepted=%s; ', case when f_ai is not null then 'PASS' else 'FAIL' end);

  -- The author is the RENTER's occupancy, never the model.
  select count(*) into n from public.property_findings
   where id=f_ai and documented_by_occupancy_id=o_a and source='AI_ASSISTED';
  r := r || format('F2 author-is-the-renter=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,source,source_ai_observation_id,idempotency_key)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'WATER_STAIN','second one','AI_ASSISTED',obs_shared,'ai-key-0002');
    wrote:=true;
  exception when unique_violation then null; when others then null; end;
  r := r || format('F3 one-finding-per-observation=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,source,idempotency_key)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'WATER_STAIN','no observation','AI_ASSISTED','ai-key-0003');
    wrote:=true;
  exception when others then null; end;
  r := r || format('F4 AI_ASSISTED-needs-an-observation=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,source,source_ai_observation_id,idempotency_key)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'WATER_STAIN','manual with obs','MANUAL',obs_priv,'ai-key-0004');
    wrote:=true;
  exception when others then null; end;
  r := r || format('F5 MANUAL-cannot-name-an-observation=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Manual findings still work exactly as 0035 shipped them.
  insert into public.property_findings
    (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
     documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
     category,description,idempotency_key)
  values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'OTHER','Manual note','manual-key-0001')
  returning id into f_manual;
  r := r || format('F6 MANUAL-finding-regression=%s; ', case when f_manual is not null then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin update public.property_findings set source_ai_observation_id=obs_priv where id=f_ai; wrote:=true;
  exception when others then null; end;
  r := r || format('F7 ai-source-frozen-by-guard=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ R. RUNTIME RLS ══════════════
  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_ai_observations where id=obs_shared;
  r := r || format('R1 requester-reads-own-observation=%s; ', case when n=1 then 'PASS' else 'FAIL' end);
  select count(*) into n from public.property_ai_observations where id=obs_priv;
  r := r || format('R2 requester-reads-own-private-observation=%s; ', case when n=1 then 'PASS' else 'FAIL' end);
  select count(*) into n from public.property_ai_runs;
  r := r || format('R3 runs-unreadable-even-to-requester=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_ai_observation_media;
  r := r || format('R4 observation-media-unreadable=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_findings where id=f_ai;
  r := r || format('R5 requester-reads-own-AI-finding(control)=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_ai_observations;
  r := r || format('R6 housemate-reads-NO-observations=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_occupancies where property_id=pa;
  r := r || format('R7 housemate-still-reads-occupancies(control)=%s; ', case when n>0 then 'PASS' else 'FAIL' end);

  -- ══════════════ W. NO BROWSER WRITES ══════════════
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);

  wrote:=false;
  begin
    insert into public.property_ai_runs
      (property_id,inspection_id,inspection_room_id,requested_by_occupancy_id,
       requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       provider,model,model_version,prompt_contract_version,taxonomy_version,
       context_contract_version,processing_contract_version,input_fingerprint)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'mock','m','v',1,1,1,1,repeat('7',64));
    wrote:=true;
  exception when others then null; end;
  r := r || format('W1 client-cannot-INSERT-run=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  update public.property_ai_runs set status='CANCELLED' where id=run_priv;
  get diagnostics n = row_count;
  r := r || format('W2 client-cannot-UPDATE-run=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  wrote:=false;
  begin
    insert into public.property_ai_observations
      (ai_run_id,requested_by_occupancy_id,inspection_room_id,room_scope_snapshot,subject_occupancy_id,
       category,description_ai,confidence_band,evidence_quality)
    values (run_priv,o_a,ir_priv,'PRIVATE',o_a,'OTHER_VISIBLE_CONCERN','client made this up','LOW','USABLE');
    wrote:=true;
  exception when others then null; end;
  r := r || format('W3 client-cannot-INSERT-observation=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  update public.property_ai_observations set review_status='REJECTED' where id=obs_priv;
  get diagnostics n = row_count;
  r := r || format('W4 client-cannot-UPDATE-observation=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  delete from public.property_ai_observations where id=obs_priv;
  get diagnostics n = row_count;
  r := r || format('W5 client-cannot-DELETE-observation=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  wrote:=false;
  begin insert into public.property_ai_observation_media (observation_id,media_id)
        values (obs_priv,m_priv); wrote:=true;
  exception when others then null; end;
  r := r || format('W6 client-cannot-INSERT-evidence-link=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Load-bearing: left as `authenticated`, the rollback runs as the wrong role.
  reset role;

  raise exception 'SENTINEL|%', r;
end $$;

-- ── EXPECTED ───────────────────────────────────────────────────────────────
-- GRANTctl runs_sel=t obs_sel=t obsmedia_sel=t find_sel=t   (controls)
--
-- 44 assertions, all PASS:
--   T1–T6   structure          (6)
--   C1–C6   run coherence      (6)
--   G1–G3   run guard          (3)
--   O1–O6   observations       (6)
--   E1–E3   evidence lineage   (3)
--   F1–F7   AI-assisted finding(7)
--   R1–R7   runtime RLS        (7)
--   W1–W6   no browser writes  (6)
--
-- NOTE on R3/R4: `property_ai_runs` and `property_ai_observation_media` have
-- ZERO policies by design, so a zero-row read is deny-all working. The GRANTctl
-- prefix is what distinguishes that from a revoked privilege.
