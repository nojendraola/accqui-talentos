-- verify-0030-rls.sql — runtime checks for the proximity gate and capture sessions.
--
-- RUN THIS AFTER APPLYING 0030.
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
-- It proves the DATABASE invariants: relationship integrity, the PASSED-attempt
-- requirement, one-active-session, TTL bounds, provenance agreement, and the RLS
-- read boundaries.
-- It does NOT prove the SERVICE-layer rules — the feature flag, the rate limit,
-- the accuracy-before-distance ordering and the eligibility checks live in
-- TypeScript and are covered by tests/unit/proximity.test.ts and
-- tests/unit/capture-session.test.ts. Do not read a pass here as covering those.

do $$
declare
  ua uuid; ub uuid;
  pa uuid; t1 uuid; t2 uuid;
  o_a uuid; o_b uuid; o_future uuid;
  insp uuid; p_a uuid; p_b uuid;
  r_kitchen uuid;
  att_pass uuid; att_fail uuid; att_denied uuid;
  att_acc uuid; att_noanchor uuid; att_b uuid;
  sess uuid; sess_b uuid;
  n int; r text := ''; wrote bool; sqst text; cname text;
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users where id <> ua order by created_at limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  r := r || format('GRANTctl sess_sel=%s att_sel=%s loc_sel=%s anchor_sel=%s | ',
    has_table_privilege('authenticated','public.capture_sessions','SELECT'),
    has_table_privilege('authenticated','public.capture_gate_attempts','SELECT'),
    has_table_privilege('authenticated','public.capture_gate_attempt_location','SELECT'),
    has_table_privilege('authenticated','public.property_address_anchors','SELECT'));

  -- ── Fixtures: HMO shape, two tenancies, one property ──
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('24 Example Street','24 Example Street','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t1;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t2;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ua,t1,'ACTIVE',true,current_date,'SELF_CREATED') returning id into o_a;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,t2,'ACTIVE',false,current_date,'INVITATION') returning id into o_b;
  insert into public.property_rooms (property_id,room_type,display_name,scope)
  values (pa,'kitchen','Kitchen','SHARED') returning id into r_kitchen;
  insert into public.property_address_anchors
    (property_id,provider,latitude,longitude,coordinate_quality)
  values (pa,'test',53.801277,-1.548567,'APPROXIMATE');

  select public.create_property_inspection(pa,o_a,now(),now()+interval '14 days') into insp;
  update public.property_inspections set status='IN_PROGRESS', started_at=now() where id=insp;
  select id into p_a from public.inspection_participants
   where inspection_id=insp and property_occupancy_id=o_a;
  insert into public.inspection_participants
    (inspection_id,property_id,property_occupancy_id,role,status)
  values (insp,pa,o_b,'CONTRIBUTOR','ACTIVE') returning id into p_b;
  r := r || 'F1 HMO-two-tenancies-participate=PASS; ';

  -- ── A. Gate attempts ──
  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,
     algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',10,12.5,110,1) returning id into att_pass;
  r := r || 'A1 passed-attempt-recorded=PASS; ';

  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,
     algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_FAILED_DISTANCE',10,900,110,1) returning id into att_fail;

  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_PERMISSION_DENIED',1) returning id into att_denied;
  r := r || 'A2 permission-denied-attempt-needs-no-numbers=PASS; ';

  -- A PASSED attempt must carry the numbers that justify it.
  wrote:=false;
  begin
    insert into public.capture_gate_attempts
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,result,algorithm_version)
    values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',1); wrote:=true;
  exception when others then null; end;
  r := r || format('A3 unjustified-PASS-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- A PASS whose distance exceeds its radius is incoherent.
  wrote:=false;
  begin
    insert into public.capture_gate_attempts
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
    values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',10,900,110,1); wrote:=true;
  exception when others then null; end;
  r := r || format('A4 PASS-with-distance>radius-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- A failure caused by a poor fix must still RECORD the accuracy that caused it.
  -- Otherwise the one number that explains the refusal is the one we threw away,
  -- and "your GPS was too vague" becomes unfalsifiable after the fact.
  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_FAILED_ACCURACY',5000,1) returning id into att_acc;
  select count(*) into n from public.capture_gate_attempts
   where id=att_acc and reported_accuracy_metres=5000;
  r := r || format('A5 accuracy-preserved-on-accuracy-failure=%s; ',
    case when n=1 then 'PASS' else 'FAIL' end);

  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,algorithm_version)
  values (pa,insp,p_a,o_a,'PROXIMITY_NO_PROPERTY_ANCHOR',1) returning id into att_noanchor;

  -- The decision table must carry NO position, ever. Checked against the catalog
  -- rather than a row, so it cannot be satisfied by a merely-empty column.
  select count(*) into n from information_schema.columns
   where table_schema='public' and table_name='capture_gate_attempts'
     and (column_name like '%latitude%' or column_name like '%longitude%');
  r := r || format('A6 decision-table-has-NO-coordinate-columns=%s; ',
    case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  -- ── B. Location provenance ──
  insert into public.capture_gate_attempt_location
    (capture_gate_attempt_id,device_latitude,device_longitude,
     property_latitude_used,property_longitude_used,
     reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,anchor_quality_used)
  values (att_pass,53.801300,-1.548600,53.801277,-1.548567,10,12.5,110,'APPROXIMATE');
  r := r || 'B1 location-provenance-recorded=PASS; ';

  -- Numbers must agree with the parent, or the readable record and the private
  -- provenance could tell different stories.
  wrote:=false;
  begin
    insert into public.capture_gate_attempt_location
      (capture_gate_attempt_id,device_latitude,device_longitude,
       property_latitude_used,property_longitude_used,
       reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,anchor_quality_used)
    values (att_fail,53.9,-1.5,53.801277,-1.548567,10,111111,110,'APPROXIMATE'); wrote:=true;
  exception when others then null; end;
  r := r || format('B2 disagreeing-provenance-rejected=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- A permission-denied attempt has no position; it must not acquire one.
  wrote:=false;
  begin
    insert into public.capture_gate_attempt_location
      (capture_gate_attempt_id,device_latitude,device_longitude,
       property_latitude_used,property_longitude_used,
       reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,anchor_quality_used)
    values (att_denied,53.8,-1.5,53.801277,-1.548567,10,12.5,110,'APPROXIMATE'); wrote:=true;
  exception when others then null; end;
  r := r || format('B3 denied-attempt-cannot-carry-location=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ── C. Capture sessions ──
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_a,o_a,att_pass,'ACTIVE',now(),now()+interval '30 minutes')
  returning id into sess;
  r := r || 'C1 session-from-PASSED-attempt=PASS; ';

  -- THE CORE RULE: a session citing a FAILED attempt is unrepresentable.
  wrote:=false; sqst:='';
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_b,o_b,att_fail,'ACTIVE',now(),now()+interval '30 minutes'); wrote:=true;
  exception when others then get stacked diagnostics sqst = returned_sqlstate; end;
  r := r || format('C2 session-from-FAILED-attempt-REJECTED=%s(%s=%s); ',
    case when wrote then 'FAIL' else 'PASS' end, sqst,
    case sqst when '23503' then 'compositeFK' when '23514' then 'check' else 'other' end);

  -- A session may not cite ANOTHER participant's successful check.
  wrote:=false;
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_b,o_b,att_pass,'ACTIVE',now(),now()+interval '30 minutes'); wrote:=true;
  exception when others then null; end;
  r := r || format('C3 session-citing-other-participants-attempt-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- ONE ACTIVE SESSION per participant per inspection.
  -- The SQLSTATE is asserted, not merely the refusal: the server action's recovery
  -- branch keys on the literal '23505' to tell "someone else won the race" apart
  -- from a real failure. If this were raised by anything else that branch would be
  -- dead code reading as coverage.
  wrote:=false; sqst:=''; cname:='';
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_a,o_a,att_pass,'ACTIVE',now(),now()+interval '30 minutes'); wrote:=true;
  exception when others then
    get stacked diagnostics sqst = returned_sqlstate, cname = constraint_name;
  end;
  r := r || format('C4 second-ACTIVE-session-REJECTED=%s(%s/%s, branch-literal-ok=%s); ',
    case when wrote then 'FAIL' else 'PASS' end, sqst, coalesce(cname,'-'),
    case when sqst='23505' then 'YES' else 'NO' end);

  -- ...and retiring the stale row first clears the index, so the ordinary
  -- "session lapsed, check again" path never reaches that recovery branch at all.
  update public.capture_sessions set status='EXPIRED'
   where inspection_participant_id=p_a and status='ACTIVE';
  wrote:=false;
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_a,o_a,att_pass,'ACTIVE',now(),now()+interval '30 minutes')
    returning id into sess; wrote:=true;
  exception when others then get stacked diagnostics sqst = returned_sqlstate; end;
  r := r || format('C4b retire-then-create-SUCCEEDS=%s; ',
    case when wrote then 'PASS' else 'FAIL('||sqst||')' end);

  -- Expiry sanity + the TTL ceiling.
  wrote:=false;
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_b,o_b,att_pass,'EXPIRED',now(),now()-interval '1 minute'); wrote:=true;
  exception when others then null; end;
  r := r || format('C5 expiry-before-start-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_b,o_b,att_pass,'EXPIRED',now(),now()+interval '5 hours'); wrote:=true;
  exception when others then null; end;
  r := r || format('C6 over-ceiling-TTL-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- A session may never be extended — re-checking creates the next one.
  wrote:=false;
  begin update public.capture_sessions set expires_at = now()+interval '90 minutes' where id=sess; wrote:=true;
  exception when others then null; end;
  r := r || format('C7 session-expiry-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.capture_sessions set inspection_participant_id=p_b where id=sess; wrote:=true;
  exception when others then null; end;
  r := r || format('C8 session-identity-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- A failed check of ANY kind is not a pass. Distance was C2; accuracy and
  -- "we have no anchor" must be refused by the same structure, not by the caller
  -- remembering to check.
  wrote:=false;
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_a,o_a,att_acc,'ACTIVE',now(),now()+interval '30 minutes'); wrote:=true;
  exception when others then null; end;
  r := r || format('C9 session-from-ACCURACY-failure-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_a,o_a,att_noanchor,'ACTIVE',now(),now()+interval '30 minutes'); wrote:=true;
  exception when others then null; end;
  r := r || format('C10 session-from-NO-ANCHOR-REJECTED=%s; ',
    case when wrote then 'FAIL' else 'PASS' end);

  -- ── HMO CONCURRENCY ──
  -- One-active-session is per PARTICIPANT, never per inspection or per property.
  -- Housemates on separate tenancies must be able to capture at the same time; if
  -- C4's uniqueness were scoped any wider this would fail, and the room-by-room
  -- HMO — the case this whole design exists for — would serialise to one person.
  insert into public.capture_gate_attempts
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,
     algorithm_version)
  values (pa,insp,p_b,o_b,'PROXIMITY_PASSED',10,20,110,1) returning id into att_b;
  insert into public.capture_sessions
    (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
     gate_attempt_id,status,started_at,expires_at)
  values (pa,insp,p_b,o_b,att_b,'ACTIVE',now(),now()+interval '30 minutes')
  returning id into sess_b;
  select count(*) into n from public.capture_sessions
   where inspection_id=insp and status='ACTIVE';
  r := r || format('C11 concurrent-ACTIVE-sessions-one-inspection=%s(%s); ',
    n, case when n>=2 then 'PASS' else 'FAIL' end);

  -- Re-checking must be able to stamp the session without touching its clock.
  update public.capture_sessions set last_rechecked_at=now() where id=sess;
  r := r || 'C12 recheck-stamp-allowed=PASS; ';

  -- ── Close semantics ──
  -- Closed on B's session, deliberately: A's session must stay ACTIVE because the
  -- RLS reads below depend on it.
  update public.capture_sessions set status='CLOSED', closed_at=now() where id=sess_b;
  select count(*) into n from public.capture_sessions where id=sess_b and status='ACTIVE';
  r := r || format('C13 close-removes-ACTIVE=%s; ', case when n=0 then 'PASS' else 'FAIL' end);

  -- A CLOSED session without a closing time is a record that cannot say when it
  -- stopped being authority. Refused. (Run against A's session, which stays ACTIVE
  -- precisely because this is rejected.)
  wrote:=false;
  begin update public.capture_sessions set status='CLOSED', closed_at=null where id=sess; wrote:=true;
  exception when others then null; end;
  r := r || format('C14 CLOSED-requires-closed_at=%s; ', case when wrote then 'FAIL' else 'PASS' end);
  select count(*) into n from public.capture_sessions where id=sess and status='ACTIVE';
  r := r || format('C15 A-session-still-ACTIVE-for-RLS-phase=%s; ',
    case when n=1 then 'PASS' else 'FAIL' end);

  -- ══════════════ RUNTIME RLS ══════════════
  set local role authenticated;

  -- User A owns the session.
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.capture_sessions where id=sess;
  r := r || format('D1 owner-reads-own-session=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  -- THE DENY-ALL TABLES. Even the person whose position it is cannot read it.
  select count(*) into n from public.capture_gate_attempt_location;
  r := r || format('D2 LOCATION-table-denied=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.capture_gate_attempts;
  r := r || format('D3 gate-attempts-denied=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_address_anchors;
  r := r || format('D4 property-anchor-denied=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);

  -- Direct writes are server-only.
  wrote:=false;
  begin
    insert into public.capture_gate_attempts
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       result,reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,algorithm_version)
    values (pa,insp,p_a,o_a,'PROXIMITY_PASSED',1,1,110,1); wrote:=true;
  exception when others then null; end;
  r := r || format('D5 client-cannot-forge-PASSED-attempt=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin
    insert into public.capture_sessions
      (property_id,inspection_id,inspection_participant_id,property_occupancy_id,
       gate_attempt_id,status,started_at,expires_at)
    values (pa,insp,p_a,o_a,att_pass,'ACTIVE',now(),now()+interval '30 minutes'); wrote:=true;
  exception when others then null; end;
  r := r || format('D6 client-cannot-create-session=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.capture_sessions set expires_at=now()+interval '90 minutes' where id=sess; wrote:=true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.capture_sessions
     where id=sess and expires_at > now()+interval '60 minutes';
    r := r || format('D7 client-cannot-extend-session=%s; ', case when n=0 then 'PASS(0rows)' else 'FAIL' end);
  else r := r || 'D7 client-cannot-extend-session=PASS; '; end if;

  -- Housemate B must NOT see A's capture-session diagnostics.
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.capture_sessions where id=sess;
  r := r || format('D8 housemate-cannot-read-others-session=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  -- ...but B can still see the inspection itself (0029 policy), so D8 is a real
  -- session-scoped denial rather than a blanket one.
  select count(*) into n from public.property_inspections where id=insp;
  r := r || format('D9 housemate-still-reads-inspection(control)=%s; ', case when n=1 then 'PASS' else 'FAIL' end);

  -- Writing a position directly would let a client author its own provenance.
  wrote:=false;
  begin
    insert into public.capture_gate_attempt_location
      (capture_gate_attempt_id,device_latitude,device_longitude,
       property_latitude_used,property_longitude_used,
       reported_accuracy_metres,calculated_distance_metres,effective_radius_metres,anchor_quality_used)
    values (att_b,1,1,1,1,1,1,1,'APPROXIMATE'); wrote:=true;
  exception when others then null; end;
  r := r || format('D10 client-cannot-write-LOCATION-row=%s; ', case when wrote then 'FAIL' else 'PASS' end);
  reset role;

  -- ── Temporal access: joining later never backdates ──
  -- An occupancy that starts in the future is not a way into a running inspection.
  update public.property_occupancies set status='REVOKED' where id=o_b;
  insert into public.property_occupancies
    (property_id,user_id,status,can_manage,starts_on,occupancy_source)
  values (pa,ub,'ACTIVE',false,current_date+400,'INVITATION') returning id into o_future;
  wrote:=false;
  begin
    insert into public.inspection_participants
      (inspection_id,property_id,property_occupancy_id,role,status)
    values (insp,pa,o_future,'CONTRIBUTOR','ACTIVE'); wrote:=true;
  exception when others then null; end;
  r := r || format('T1 future-occupant-cannot-participate=%s', case when wrote then 'FAIL' else 'PASS' end);

  raise exception 'SENTINEL|%', r;
end $$;
