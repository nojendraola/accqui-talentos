-- verify-0035-rls.sql — runtime checks for the human findings foundation.
--
-- RUN THIS AFTER APPLYING 0035.
--
-- ── HOW TO RUN IT SAFELY ───────────────────────────────────────────────────
-- One `do $$ … $$` block ending in a deliberate `raise exception 'SENTINEL|…'`.
-- That is not a failure — it is how the results come back AND how the rollback
-- is guaranteed under every client, including API/MCP wrappers that autocommit.
-- Nothing is left behind.
--
-- POSITIVE CONTROLS are included: without them a missing GRANT produces zero
-- rows everywhere and looks exactly like RLS working.
--
-- Structural counts are PARSED from the live catalog rather than hand-asserted,
-- so a miscount in a comment cannot make a broken migration look correct.
--
-- ── WHAT THIS CAN AND CANNOT PROVE ────────────────────────────────────────
-- It proves DATABASE invariants: composite lineage, privacy coherence, evidence
-- lineage, the withdrawal transition, immutability of authorship, and the
-- documenter-only read boundary.
--
-- It proves NOTHING about the server actions' authorisation, which is where the
-- inspection state, participant eligibility and private-room authority are
-- judged. That is tests/integration/findings.test.ts.

do $$
declare
  ua uuid; ub uuid; pa uuid; pb uuid; t1 uuid; t2 uuid;
  o_a uuid; o_b uuid; insp uuid; p_a uuid; p_b uuid;
  rm_shared uuid; rm_priv uuid; ir_shared uuid; ir_priv uuid;
  att uuid; sess uuid; m_shared uuid; m_priv uuid; m_other_room uuid;
  f_shared uuid; f_priv uuid;
  n int; r text := ''; wrote bool;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  -- ══════════════ GRANT POSITIVE CONTROLS ══════════════
  r := r || format('GRANTctl find_sel=%s fmedia_sel=%s media_sel=%s | ',
    has_table_privilege('authenticated','public.property_findings','SELECT'),
    has_table_privilege('authenticated','public.property_finding_media','SELECT'),
    has_table_privilege('authenticated','public.property_media','SELECT'));

  -- ══════════════ STRUCTURE (parsed, not asserted) ══════════════
  select count(*) into n from pg_constraint
   where conrelid='public.property_findings'::regclass and contype='f';
  r := r || format('T1 findings-FK-count=%s(%s); ', case when n=7 then 'PASS' else 'FAIL' end, n);

  select count(*) into n from pg_constraint
   where conrelid='public.property_findings'::regclass and contype='f' and confupdtype='a' and confdeltype='a';
  r := r || format('T2 all-FKs-NO-ACTION=%s(%s); ', case when n=7 then 'PASS' else 'FAIL' end, n);

  select count(*) into n from pg_policy where polrelid='public.property_findings'::regclass and polcmd <> 'r';
  r := r || format('T3 no-write-policies-on-findings=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from pg_policy where polrelid='public.property_finding_media'::regclass and polcmd <> 'r';
  r := r || format('T4 no-write-policies-on-evidence=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  select count(*) into n from pg_policy where polrelid='storage.objects'::regclass;
  r := r || format('T5 storage-policies-untouched=%s(%s); ', case when n=13 then 'PASS' else 'FAIL' end, n);

  -- ══════════════ FIXTURES ══════════════
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('35 Finding Street','35 Finding Street','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('99 Other Street','99 Other Street','LS61AB','ENGLAND',ub) returning id into pb;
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

  -- READY media in the shared room, the private room, and a second shared item.
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA','f/s.jpg',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'F-0035-S')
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
  values (pa,insp,ir_priv,rm_priv,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA','f/p.jpg',
          now()+interval '10 min',now()+interval '10 min','PRIVATE',o_a,'F-0035-P')
  returning id into m_priv;
  update public.property_media set status='UPLOADED' where id=m_priv;
  update public.property_media set status='FINALISING' where id=m_priv;
  update public.property_media set status='READY', mime_type='image/jpeg', size_bytes=1000,
    width=100, height=100, sha256=repeat('b',64), server_received_at=now(), finalised_at=now(),
    storage_provider='SUPABASE' where id=m_priv;

  -- ══════════════ C. COHERENCE ══════════════
  insert into public.property_findings
    (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
     documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
     category,description,idempotency_key)
  values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'WATER_STAIN','Brown mark above the sink','key-shared-0001')
  returning id into f_shared;
  r := r || format('C1 shared-finding-accepted=%s; ', case when f_shared is not null then 'PASS' else 'FAIL' end);

  insert into public.property_findings
    (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
     documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
     category,description,idempotency_key)
  values (pa,insp,ir_priv,o_a,p_a,'PRIVATE',o_a,'DAMP_OR_MOISTURE_MARKING','Damp patch behind the wardrobe','key-private-0001')
  returning id into f_priv;
  r := r || format('C2 private-finding-accepted=%s; ', case when f_priv is not null then 'PASS' else 'FAIL' end);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,idempotency_key)
    values (pa,insp,ir_priv,o_a,p_a,'PRIVATE',null,'WATER_STAIN','no subject','key-x1');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C3 PRIVATE-without-subject-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,idempotency_key)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',o_a,'WATER_STAIN','subject on shared','key-x2');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C4 SHARED-with-subject-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- The composite FK to inspection_rooms(id, room_scope): a finding cannot claim
  -- a scope its own room does not have.
  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,idempotency_key)
    values (pa,insp,ir_shared,o_a,p_a,'PRIVATE',o_a,'WATER_STAIN','wrong scope','key-x3');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C5 scope-must-match-the-room=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- The composite FK tying participant to occupancy.
  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,idempotency_key)
    values (pa,insp,ir_shared,o_b,p_a,'SHARED',null,'WATER_STAIN','mismatched author','key-x4');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C6 participant-must-match-occupancy=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,idempotency_key)
    values (pb,insp,ir_shared,o_a,p_a,'SHARED',null,'WATER_STAIN','cross property','key-x5');
    wrote:=true;
  exception when others then null; end;
  r := r || format('C7 cross-property-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,idempotency_key)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'WATER_STAIN','dup key','key-shared-0001');
    wrote:=true;
  exception when unique_violation then null; when others then null; end;
  r := r || format('C8 idempotency-key-unique=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ E. EVIDENCE LINEAGE ══════════════
  insert into public.property_finding_media (finding_id,media_id) values (f_shared,m_shared);
  r := r || 'E1 same-room-evidence-accepted=PASS; ';

  wrote:=false;
  begin insert into public.property_finding_media (finding_id,media_id) values (f_shared,m_priv); wrote:=true;
  exception when others then null; end;
  r := r || format('E2 private-media-on-shared-finding-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin insert into public.property_finding_media (finding_id,media_id) values (f_priv,m_shared); wrote:=true;
  exception when others then null; end;
  r := r || format('E3 shared-media-on-private-finding-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin insert into public.property_finding_media (finding_id,media_id) values (f_shared,m_shared); wrote:=true;
  exception when unique_violation then null; when others then null; end;
  r := r || format('E4 duplicate-link-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Non-READY media may not be cited.
  insert into public.property_media
    (property_id,inspection_id,inspection_room_id,property_room_id,
     inspection_participant_id,property_occupancy_id,capture_session_id,
     media_type,capture_method,original_object_path,upload_expires_at,finalisation_deadline,
     room_scope_snapshot,subject_occupancy_id,idempotency_key)
  values (pa,insp,ir_shared,rm_shared,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA','f/pending.jpg',
          now()+interval '10 min',now()+interval '10 min','SHARED',null,'F-0035-PEND')
  returning id into m_other_room;
  wrote:=false;
  begin insert into public.property_finding_media (finding_id,media_id) values (f_shared,m_other_room); wrote:=true;
  exception when others then null; end;
  r := r || format('E5 non-READY-media-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ G. GUARD ══════════════
  wrote:=false;
  begin update public.property_findings set inspection_room_id=ir_priv where id=f_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('G1 room-immutable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_findings set documented_by_occupancy_id=o_b where id=f_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('G2 authorship-immutable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Substance IS editable in 0035: there is no response table yet, so nothing
  -- can have been agreed with. The freeze arrives with the responses.
  update public.property_findings set description='Brown mark above the sink, larger than before'
   where id=f_shared;
  r := r || 'G3 substance-editable-while-unopposed=PASS; ';

  update public.property_findings set status='WITHDRAWN', withdrawn_at=now() where id=f_shared;
  r := r || 'G4 withdraw-allowed=PASS; ';

  wrote:=false;
  begin update public.property_findings set status='DOCUMENTED', withdrawn_at=null where id=f_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('G5 un-withdraw-refused=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_findings set status='WITHDRAWN' where id=f_priv; wrote:=true;
  exception when others then null; end;
  r := r || format('G6 withdrawn-needs-timestamp=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══════════════ R. RUNTIME RLS ══════════════
  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_findings where id=f_shared;
  r := r || format('R1 documenter-reads-own-SHARED=%s; ', case when n=1 then 'PASS' else 'FAIL' end);
  select count(*) into n from public.property_findings where id=f_priv;
  r := r || format('R2 documenter-reads-own-PRIVATE=%s; ', case when n=1 then 'PASS' else 'FAIL' end);
  select count(*) into n from public.property_finding_media where finding_id=f_shared;
  r := r || format('R3 documenter-reads-own-evidence-link=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  -- The housemate: V1 is documenter-only even for a SHARED room.
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_findings;
  r := r || format('R4 housemate-reads-NO-findings=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_finding_media;
  r := r || format('R5 housemate-reads-NO-evidence-links=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_occupancies where property_id=pa;
  r := r || format('R6 housemate-still-reads-occupancies(control)=%s; ', case when n>0 then 'PASS' else 'FAIL' end);

  -- ══════════════ W. NO BROWSER WRITES ══════════════
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);

  wrote:=false;
  begin
    insert into public.property_findings
      (property_id,inspection_id,inspection_room_id,documented_by_occupancy_id,
       documented_by_participant_id,room_scope_snapshot,subject_occupancy_id,
       category,description,idempotency_key)
    values (pa,insp,ir_shared,o_a,p_a,'SHARED',null,'OTHER','client insert','key-client-1');
    wrote:=true;
  exception when others then null; end;
  r := r || format('W1 client-cannot-INSERT-finding=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  update public.property_findings set description='client edit' where id=f_priv;
  get diagnostics n = row_count;
  r := r || format('W2 client-cannot-UPDATE-finding=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  delete from public.property_findings where id=f_priv;
  get diagnostics n = row_count;
  r := r || format('W3 client-cannot-DELETE-finding=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  wrote:=false;
  begin insert into public.property_finding_media (finding_id,media_id) values (f_priv,m_priv); wrote:=true;
  exception when others then null; end;
  r := r || format('W4 client-cannot-INSERT-evidence-link=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  delete from public.property_finding_media where finding_id=f_shared;
  get diagnostics n = row_count;
  r := r || format('W5 client-cannot-DELETE-evidence-link=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  -- Load-bearing: left as `authenticated`, the rollback runs as the wrong role.
  reset role;

  raise exception 'SENTINEL|%', r;
end $$;

-- ── EXPECTED ───────────────────────────────────────────────────────────────
-- GRANTctl find_sel=t fmedia_sel=t media_sel=t   (controls, not results)
--
-- 35 assertions, all PASS:
--   T1–T5   structure            (5)
--   C1–C8   coherence            (8)
--   E1–E5   evidence lineage     (5)
--   G1–G6   guard                (6)
--   R1–R6   runtime RLS          (6)
--   W1–W5   no browser writes    (5)
--
-- If GRANTctl find_sel=f, R4/R5 are meaningless — a revoked GRANT and a
-- documenter-only policy produce identical zero-row results.
