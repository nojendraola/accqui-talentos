-- verify-0037-rls.sql — runtime checks for remote AI execution.
--
-- RUN THIS AFTER APPLYING 0037.
--
-- One `do $$ … $$` block ending in a deliberate `raise exception 'SENTINEL|…'`.
-- That is the SUCCESS path: it returns the results AND guarantees the rollback
-- under every client, including MCP wrappers that autocommit.
--
-- POSITIVE CONTROLS included. Without them a missing GRANT produces zero rows
-- everywhere and looks exactly like RLS working — the two are indistinguishable
-- from the outside, and only one of them survives someone "fixing" grants later.
--
-- ── WHAT THIS PROVES ──────────────────────────────────────────────────────
-- That the frozen input mapping is unreachable and unforgeable from a browser
-- session, that the callback credential is unreadable and unwritable, and that
-- the run-media guard refuses media from another room or another occupancy.
--
-- ── WHAT IT DOES NOT PROVE ────────────────────────────────────────────────
-- Nothing about the dispatcher, the callback route, token comparison or the
-- reaper. Those are code, covered by tests/unit and tests/integration.

do $$
declare
  ua uuid; ub uuid;
  prop uuid; t1 uuid; t2 uuid; o_a uuid; o_b uuid;
  insp uuid; p_a uuid; p_b uuid;
  rm_shared uuid; rm_other uuid; ir_shared uuid; ir_other uuid;
  att uuid; sess uuid; att_b uuid; sess_b uuid;
  m_a uuid; m_b uuid; m_other_room uuid;
  run_a uuid;
  n int; r text := ''; ok bool;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  -- ── POSITIVE GRANT CONTROLS ──
  -- These MUST be true. If they were false, every "0 rows" below would be a
  -- missing grant wearing RLS's clothes.
  r := r || format('GRANTctl runmedia_sel=%s runmedia_ins=%s runs_sel=%s | ',
    has_table_privilege('authenticated','public.property_ai_run_media','SELECT'),
    has_table_privilege('authenticated','public.property_ai_run_media','INSERT'),
    has_table_privilege('authenticated','public.property_ai_runs','SELECT'));

  -- ── STRUCTURE ──
  select count(*) into n from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
   where ns.nspname='public' and c.relname='property_ai_run_media' and c.relrowsecurity;
  r := r || format('rls_on=%s ', n);
  select count(*) into n from pg_policies
   where schemaname='public' and tablename='property_ai_run_media';
  r := r || format('policies=%s ', n);

  -- ── FIXTURE ──
  insert into public.properties (normalized_address, address_line1, postcode, jurisdiction, created_by)
  values ('VERIFY0037 1 Remote Way','VERIFY0037 1 Remote Way','LS61AA','ENGLAND', ua)
  returning id into prop;
  insert into public.tenancies (property_id, status) values (prop,'ACTIVE') returning id into t1;
  insert into public.tenancies (property_id, status) values (prop,'ACTIVE') returning id into t2;
  insert into public.property_occupancies (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (prop, ua, t1, 'ACTIVE', true, current_date - 30, 'SELF_CREATED') returning id into o_a;
  insert into public.property_occupancies (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (prop, ub, t2, 'ACTIVE', false, current_date - 30, 'INVITATION') returning id into o_b;

  insert into public.property_rooms (property_id, room_type, display_name, scope)
  values (prop,'kitchen','Kitchen','SHARED') returning id into rm_shared;
  insert into public.property_rooms (property_id, room_type, display_name, scope)
  values (prop,'hallway','Hallway','SHARED') returning id into rm_other;

  select public.create_property_inspection(prop, o_a, now() - interval '1 day', now() + interval '14 days')
    into insp;
  update public.property_inspections set status='IN_PROGRESS', started_at=now() where id=insp;

  select id into p_a from public.inspection_participants
   where inspection_id=insp and property_occupancy_id=o_a;
  insert into public.inspection_participants (inspection_id, property_id, property_occupancy_id, role, status)
  values (insp, prop, o_b, 'CONTRIBUTOR','ACTIVE') returning id into p_b;

  select id into ir_shared from public.inspection_rooms where inspection_id=insp and property_room_id=rm_shared;
  select id into ir_other  from public.inspection_rooms where inspection_id=insp and property_room_id=rm_other;

  insert into public.capture_gate_attempts (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
    result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (prop,insp,p_a,o_a,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att;
  insert into public.capture_sessions (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
    gate_attempt_id,status,started_at,expires_at)
  values (prop,insp,p_a,o_a,att,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess;

  insert into public.capture_gate_attempts (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
    result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
  values (prop,insp,p_b,o_b,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att_b;
  insert into public.capture_sessions (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
    gate_attempt_id,status,started_at,expires_at)
  values (prop,insp,p_b,o_b,att_b,'ACTIVE',now(),now()+interval '30 minutes') returning id into sess_b;

  -- A's media in the shared room, B's media in the SAME shared room, and A's
  -- media in a DIFFERENT room — the three cases the guard has to separate.
  -- Inlined rather than helper-extracted: `property_media` has a status guard
  -- (PENDING -> UPLOADED -> FINALISING -> READY) and freezes provenance at READY,
  -- so the fixture has to walk the real lifecycle, not shortcut it.
  insert into public.property_media (property_id,inspection_id,inspection_room_id,property_room_id,
    inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
    original_object_path,room_scope_snapshot,subject_occupancy_id,upload_expires_at,
    finalisation_deadline,idempotency_key)
  values (prop,insp,ir_shared,rm_shared,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA',
    'VERIFY0037/a.jpg','SHARED',null,now()+interval '10 min',now()+interval '10 min','VERIFY0037-a')
  returning id into m_a;
  update public.property_media set status='UPLOADED' where id=m_a;
  update public.property_media set status='FINALISING' where id=m_a;
  update public.property_media set status='READY', mime_type='image/jpeg', size_bytes=1000,
    width=100, height=100, sha256=repeat('1',64), server_received_at=now(), finalised_at=now(),
    storage_provider='SUPABASE', analysis_object_path='VERIFY0037/a-analysis.jpg',
    derivative_status='READY' where id=m_a;

  insert into public.property_media (property_id,inspection_id,inspection_room_id,property_room_id,
    inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
    original_object_path,room_scope_snapshot,subject_occupancy_id,upload_expires_at,
    finalisation_deadline,idempotency_key)
  values (prop,insp,ir_shared,rm_shared,p_b,o_b,sess_b,'PHOTO','ACCQUI_LIVE_CAMERA',
    'VERIFY0037/b.jpg','SHARED',null,now()+interval '10 min',now()+interval '10 min','VERIFY0037-b')
  returning id into m_b;
  update public.property_media set status='UPLOADED' where id=m_b;
  update public.property_media set status='FINALISING' where id=m_b;
  update public.property_media set status='READY', mime_type='image/jpeg', size_bytes=1000,
    width=100, height=100, sha256=repeat('2',64), server_received_at=now(), finalised_at=now(),
    storage_provider='SUPABASE', analysis_object_path='VERIFY0037/b-analysis.jpg',
    derivative_status='READY' where id=m_b;

  insert into public.property_media (property_id,inspection_id,inspection_room_id,property_room_id,
    inspection_participant_id,property_occupancy_id,capture_session_id,media_type,capture_method,
    original_object_path,room_scope_snapshot,subject_occupancy_id,upload_expires_at,
    finalisation_deadline,idempotency_key)
  values (prop,insp,ir_other,rm_other,p_a,o_a,sess,'PHOTO','ACCQUI_LIVE_CAMERA',
    'VERIFY0037/c.jpg','SHARED',null,now()+interval '10 min',now()+interval '10 min','VERIFY0037-c')
  returning id into m_other_room;
  update public.property_media set status='UPLOADED' where id=m_other_room;
  update public.property_media set status='FINALISING' where id=m_other_room;
  update public.property_media set status='READY', mime_type='image/jpeg', size_bytes=1000,
    width=100, height=100, sha256=repeat('3',64), server_received_at=now(), finalised_at=now(),
    storage_provider='SUPABASE', analysis_object_path='VERIFY0037/c-analysis.jpg',
    derivative_status='READY' where id=m_other_room;

  insert into public.property_ai_runs (property_id,inspection_id,inspection_room_id,
    requested_by_occupancy_id,requested_by_participant_id,room_scope_snapshot,subject_occupancy_id,
    analyzer,provider,model,model_version,prompt_contract_version,taxonomy_version,
    context_contract_version,processing_contract_version,input_fingerprint)
  values (prop,insp,ir_shared,o_a,p_a,'SHARED',null,'ROOM_OBSERVATION','gemini','gemini-3.5-flash',
    'gemini-3.5-flash@2026-08+thinkLOW',1,1,1,1, repeat('a',64))
  returning id into run_a;

  -- ── GUARD: cross-room media is refused ──
  begin
    insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
    values (run_a,'m1',m_other_room,'PHOTO_ANALYSIS',repeat('b',64),100);
    r := r || 'crossroom=ACCEPTED(BAD) ';
  exception when others then r := r || 'crossroom=refused ';
  end;

  -- ── GUARD: another occupancy's media in the SAME shared room is refused ──
  -- V1 analyses one participant's own media. A candidate derived from B's
  -- recording must never be offered to A as A's own first-hand assertion.
  begin
    insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
    values (run_a,'m1',m_b,'PHOTO_ANALYSIS',repeat('b',64),100);
    r := r || 'otheroccupancy=ACCEPTED(BAD) ';
  exception when others then r := r || 'otheroccupancy=refused ';
  end;

  -- ── the legitimate row ──
  insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
  values (run_a,'m1',m_a,'PHOTO_ANALYSIS',repeat('c',64),1234);
  r := r || 'legit_insert=ok ';

  -- ── duplicate ref (PK) ──
  begin
    insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
    values (run_a,'m1',m_a,'PHOTO_ANALYSIS',repeat('c',64),1234);
    r := r || 'dup_ref=ACCEPTED(BAD) ';
  exception when others then r := r || 'dup_ref=refused ';
  end;

  -- ── same medium under a second ref (UNIQUE) ──
  begin
    insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
    values (run_a,'m2',m_a,'PHOTO_ANALYSIS',repeat('c',64),1234);
    r := r || 'dup_medium=ACCEPTED(BAD) ';
  exception when others then r := r || 'dup_medium=refused ';
  end;

  -- ── immutability: the frozen mapping cannot be rewritten ──
  begin
    update public.property_ai_run_media set expected_size_bytes = 9 where ai_run_id = run_a;
    r := r || 'runmedia_update=ACCEPTED(BAD) ';
  exception when others then r := r || 'runmedia_update=refused ';
  end;

  -- ── CHECK coherence ──
  begin
    insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
    values (run_a,'m3',m_a,'PHOTO_ANALYSIS','not-a-sha',10);
    r := r || 'sha_format=ACCEPTED(BAD) ';
  exception when others then r := r || 'sha_format=refused ';
  end;
  begin
    insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
    values (run_a,'m4',m_a,'PHOTO_ANALYSIS',repeat('d',64),0);
    r := r || 'size_positive=ACCEPTED(BAD) ';
  exception when others then r := r || 'size_positive=refused ';
  end;

  -- ── dispatch coherence: a token without a dispatch stamp is incoherent ──
  begin
    update public.property_ai_runs set callback_token_hash = repeat('e',64) where id = run_a;
    r := r || 'dispatch_coherence=ACCEPTED(BAD) ';
  exception when others then r := r || 'dispatch_coherence=enforced ';
  end;

  -- ── the coherent dispatch DOES apply ──
  update public.property_ai_runs
     set status='RUNNING', started_at=now(), dispatched_at=now(),
         callback_token_hash=repeat('f',64), callback_expires_at=now()+interval '10 minutes'
   where id = run_a;
  r := r || 'dispatch_set=ok ';

  -- ── credentials frozen while in flight ──
  begin
    update public.property_ai_runs set callback_token_hash = repeat('0',64) where id = run_a;
    r := r || 'inflight_freeze=ACCEPTED(BAD) ';
  exception when others then r := r || 'inflight_freeze=enforced ';
  end;

  -- ═══════════════════════════════════════════════════════════════════════
  -- BROWSER BOUNDARY
  -- ═══════════════════════════════════════════════════════════════════════
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role','authenticated')::text, true);

  select count(*) into n from public.property_ai_run_media;
  r := r || format('| AUTH_A runmedia_sel=%s ', n);

  select count(*) into n from public.property_ai_runs;
  r := r || format('runs_sel=%s ', n);

  -- Even the person who REQUESTED the run cannot read the callback credential:
  -- property_ai_runs is deny-all, so there is no row to read a column from.
  select count(*) into n from public.property_ai_runs where callback_token_hash is not null;
  r := r || format('callback_hash_visible=%s ', n);

  begin
    insert into public.property_ai_run_media (ai_run_id,media_ref,media_id,derivative_kind,expected_sha256,expected_size_bytes)
    values (run_a,'m9',m_a,'PHOTO_ANALYSIS',repeat('1',64),10);
    r := r || 'auth_insert=ACCEPTED(BAD) ';
  exception when others then r := r || 'auth_insert=refused ';
  end;

  begin
    update public.property_ai_run_media set expected_size_bytes=1 where ai_run_id=run_a;
    get diagnostics n = row_count;
    r := r || format('auth_update_rows=%s ', n);
  exception when others then r := r || 'auth_update=refused ';
  end;

  begin
    delete from public.property_ai_run_media where ai_run_id=run_a;
    get diagnostics n = row_count;
    r := r || format('auth_delete_rows=%s ', n);
  exception when others then r := r || 'auth_delete=refused ';
  end;

  begin
    update public.property_ai_runs set callback_expires_at = now() + interval '1 year' where id = run_a;
    get diagnostics n = row_count;
    r := r || format('auth_mutate_callback_rows=%s ', n);
  exception when others then r := r || 'auth_mutate_callback=refused ';
  end;

  -- Occupant B, same property, sees no more than A does.
  perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role','authenticated')::text, true);
  select count(*) into n from public.property_ai_run_media;
  r := r || format('| AUTH_B runmedia_sel=%s ', n);

  reset role;

  raise exception 'SENTINEL|%', r;
end $$;
