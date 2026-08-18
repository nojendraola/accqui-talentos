-- scripts/verify-0042-documents.sql
-- Post-apply verification for migration 0042 (public.property_documents).
--
-- WHY THIS EXISTS. The Documents domain introduces the FIRST household-shared read
-- predicate in this database (SHARED = a viewer whose occupancy OVERLAPS the pinned
-- access window; PRIVATE = the uploader only). None of that can be exercised by
-- Vitest — it never reaches the database (AGENTS.md). Function/policy EXISTENCE is
-- not the test; BEHAVIOUR is. This script IMPERSONATES real users (set local role
-- authenticated + request.jwt.claims) and asserts the admit/deny matrix, the grants,
-- write-denial, immutability, and the actual output of the count aggregate.
--
-- HOW TO RUN IT SAFELY. Requires 0027–0031 AND 0042 applied, and >=2 auth.users. The
-- whole run is one `do $$ ... $$` that ends in `raise exception 'SENTINEL|...'`, so it
-- ROLLS BACK and leaves no trace. Every check appends PASS/FAIL to r; the SENTINEL
-- line carries the full result string back. Any FAIL substring = investigate.
--
-- WHAT IT PROVES (admit/deny matrix on ONE property):
--   fixtures: ua = FORMER occupant (ENDED, [-120,-40]); ub = CURRENT occupant
--             (ACTIVE, [-10, open]).
--   D_shared  SHARED window [-100,-50]  -> overlaps ua, NOT ub
--   D_current SHARED window [-10, open] -> overlaps ub, NOT ua
--   D_priv    PRIVATE subject=ua        -> ua only
--   D_pending SHARED window [-10, open] but status UPLOADED (not READY)
--   D_v1->D_v2 SHARED window [-10, open], D_v1 superseded_by D_v2
--   Expected visibility:  ua -> {D_shared, D_priv} = 2 ;  ub -> {D_current, D_v2} = 2
--   (former occupant does NOT inherit a later document; future occupant does NOT
--    inherit an earlier one; non-READY and superseded rows are invisible to all.)

begin;

do $$
declare
  ua uuid; ub uuid;
  pa uuid; t1 uuid;
  o_ua uuid; o_ub uuid;
  d_shared uuid; d_current uuid; d_priv uuid; d_pending uuid;
  d_v1 uuid; d_v2 uuid; d_purge uuid;
  n int; wrote boolean; r text := '';
  h64 text := repeat('a',64);
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users order by created_at offset 1 limit 1;
  if ua is null or ub is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 2 auth.users';
  end if;

  -- ══ G. GRANTS (role-independent; test the revoke/grant matrix explicitly) ══
  r := r || format('G1 count-fn-NOT-authenticated=%s; ',
    case when has_function_privilege('authenticated',
      'public.viewer_visible_document_count(uuid,uuid)','execute') then 'FAIL' else 'PASS' end);
  r := r || format('G2 count-fn-service_role=%s; ',
    case when has_function_privilege('service_role',
      'public.viewer_visible_document_count(uuid,uuid)','execute') then 'PASS' else 'FAIL' end);
  r := r || format('G3 shared-predicate-authenticated=%s; ',
    case when has_function_privilege('authenticated',
      'public.can_view_shared_document(uuid,uuid,date,date)','execute') then 'PASS' else 'FAIL' end);
  -- 0043 authorise/finalise/promote functions: service_role ONLY (never renter-reachable).
  r := r || format('G4 authorize-fn-NOT-authenticated=%s; ',
    case when has_function_privilege('authenticated',
      'public.authorize_property_document(uuid,uuid,uuid,uuid,text,text,text,text,uuid,uuid,date,date,date,text,text,bigint,text,uuid,timestamptz,timestamptz,integer,bigint)',
      'execute') then 'FAIL' else 'PASS' end);
  r := r || format('G5 finalize-fn-service_role=%s; ',
    case when has_function_privilege('service_role',
      'public.finalize_property_document(uuid,bigint,text,text,bigint)','execute') then 'PASS' else 'FAIL' end);
  r := r || format('G6 promote-fn-NOT-authenticated=%s; ',
    case when has_function_privilege('authenticated',
      'public.promote_property_document(uuid)','execute') then 'FAIL' else 'PASS' end);

  -- ══ F0. FIXTURES ══
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
  values ('42 Doc Street','42 Doc Street','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.tenancies (property_id,status) values (pa,'ACTIVE') returning id into t1;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,ends_on,occupancy_source)
  values (pa,ua,t1,'ENDED',false,current_date-120,current_date-40,'SELF_CREATED')
  returning id into o_ua;
  insert into public.property_occupancies
    (property_id,user_id,tenancy_id,status,can_manage,starts_on,ends_on,occupancy_source)
  values (pa,ub,t1,'ACTIVE',true,current_date-10,null,'INVITATION')
  returning id into o_ub;
  r := r || 'F0 fixtures(former ua + current ub)=PASS; ';

  -- READY docs inserted directly (guard is UPDATE-only); each carries the provenance
  -- documents_ready_is_complete demands, and title where document_type=OTHER.
  insert into public.property_documents
    (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
     visibility_snapshot,visibility_tenancy_id,access_window_start,access_window_end,status,object_path,
     mime_type,size_bytes,sha256,scan_result,ready_at,idempotency_key,
     upload_expires_at,finalisation_deadline)
  values (pa,o_ua,t1,'TENANCY_AGREEMENT','RENTER_UPLOAD','SHARED',t1,
     current_date-100,current_date-50,'READY','p/'||pa||'/d-shared.pdf',
     'application/pdf',1000,h64,'CLEAN',now(),'idem-doc-shared-01',
     now()+interval '5 min',now()+interval '10 min') returning id into d_shared;

  insert into public.property_documents
    (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
     visibility_snapshot,visibility_tenancy_id,access_window_start,access_window_end,status,object_path,
     mime_type,size_bytes,sha256,scan_result,ready_at,idempotency_key,
     upload_expires_at,finalisation_deadline)
  values (pa,o_ub,t1,'DEPOSIT_CERTIFICATE','RENTER_UPLOAD','SHARED',t1,
     current_date-10,null,'READY','p/'||pa||'/d-current.pdf',
     'application/pdf',1000,h64,'CLEAN',now(),'idem-doc-curr-01',
     now()+interval '5 min',now()+interval '10 min') returning id into d_current;

  insert into public.property_documents
    (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,title,source,
     visibility_snapshot,subject_occupancy_id,access_window_start,access_window_end,
     status,object_path,mime_type,size_bytes,sha256,scan_result,ready_at,
     idempotency_key,upload_expires_at,finalisation_deadline)
  values (pa,o_ua,t1,'OTHER','My private note','RENTER_UPLOAD','PRIVATE',o_ua,
     current_date-100,current_date-50,'READY','p/'||pa||'/d-priv.pdf',
     'application/pdf',1000,h64,'CLEAN',now(),'idem-doc-priv-01',
     now()+interval '5 min',now()+interval '10 min') returning id into d_priv;

  -- Non-READY (would otherwise be ub-visible) — must be invisible to everyone.
  insert into public.property_documents
    (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
     visibility_snapshot,visibility_tenancy_id,access_window_start,access_window_end,status,object_path,
     idempotency_key,upload_expires_at,finalisation_deadline)
  values (pa,o_ub,t1,'MOVE_IN_INVENTORY','RENTER_UPLOAD','SHARED',t1,
     current_date-10,null,'UPLOADED','p/'||pa||'/d-pending.pdf',
     'idem-doc-pend-01',now()+interval '5 min',now()+interval '10 min')
  returning id into d_pending;

  -- Supersession pair (both READY, ub-visible); D_v1 superseded by D_v2.
  insert into public.property_documents
    (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
     visibility_snapshot,visibility_tenancy_id,access_window_start,access_window_end,status,object_path,
     mime_type,size_bytes,sha256,scan_result,ready_at,idempotency_key,
     upload_expires_at,finalisation_deadline)
  values (pa,o_ub,t1,'ELECTRICAL_SAFETY_REPORT','RENTER_UPLOAD','SHARED',t1,
     current_date-10,null,'READY','p/'||pa||'/d-v1.pdf',
     'application/pdf',1000,h64,'CLEAN',now(),'idem-doc-v1-01',
     now()+interval '5 min',now()+interval '10 min') returning id into d_v1;
  insert into public.property_documents
    (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
     visibility_snapshot,visibility_tenancy_id,access_window_start,access_window_end,status,object_path,
     mime_type,size_bytes,sha256,scan_result,ready_at,idempotency_key,
     supersedes_document_id,upload_expires_at,finalisation_deadline)
  values (pa,o_ub,t1,'ELECTRICAL_SAFETY_REPORT','RENTER_UPLOAD','SHARED',t1,
     current_date-10,null,'READY','p/'||pa||'/d-v2.pdf',
     'application/pdf',1000,h64,'CLEAN',now(),'idem-doc-v2-01',
     d_v1,now()+interval '5 min',now()+interval '10 min') returning id into d_v2;
  -- Setting superseded_by on a READY row is allowed (not a frozen column); this is
  -- how the current version pointer moves without overwriting the original.
  update public.property_documents
    set superseded_by_document_id=d_v2, superseded_at=now() where id=d_v1;
  r := r || 'F1 fixtures(5 READY + 1 pending + supersession)=PASS; ';

  -- ══ E. IMMUTABILITY (service-role UPDATE of a frozen column on READY => fail) ══
  wrote:=false;
  begin update public.property_documents set object_path='p/hijack.pdf' where id=d_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E1 READY-object-path-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_documents set sha256=repeat('b',64) where id=d_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E2 READY-sha256-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_documents set visibility_snapshot='PRIVATE',subject_occupancy_id=o_ua where id=d_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E3 READY-visibility-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_documents set access_window_start=current_date-365 where id=d_shared; wrote:=true;
  exception when others then null; end;
  r := r || format('E4 READY-access-window-IMMUTABLE=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- Illegal status jump must be refused by the machine.
  wrote:=false;
  begin update public.property_documents set status='READY' where id=d_pending; wrote:=true; -- UPLOADED->READY skips SCANNING
  exception when others then null; end;
  r := r || format('E5 illegal-status-jump-REFUSED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ══ F. RUNTIME RLS (impersonated) ══
  set local role authenticated;

  -- ua = former occupant, overlaps only the past window + owns the private doc.
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_documents where id=d_shared;
  r := r || format('F2 ua-reads-overlapping-SHARED=%s; ', case when n=1 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents where id=d_priv;
  r := r || format('F3 ua-reads-own-PRIVATE=%s; ', case when n=1 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents where id=d_current;
  r := r || format('F4 ua-DENIED-later-SHARED=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents;
  r := r || format('F5 ua-total-visible=2=%s; ', case when n=2 then 'PASS' else 'FAIL('||n||')' end);

  -- ub = current occupant, overlaps only the open window; not the private doc.
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_documents where id=d_current;
  r := r || format('F6 ub-reads-current-SHARED=%s; ', case when n=1 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents where id=d_shared;
  r := r || format('F7 ub-DENIED-earlier-SHARED=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents where id=d_priv;
  r := r || format('F8 ub-DENIED-others-PRIVATE=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents where id=d_pending;
  r := r || format('F9 ub-DENIED-nonREADY=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents where id=d_v1;
  r := r || format('F10 ub-DENIED-superseded=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents where id=d_v2;
  r := r || format('F11 ub-reads-current-version=%s; ', case when n=1 then 'PASS' else 'FAIL('||n||')' end);
  select count(*) into n from public.property_documents;
  r := r || format('F12 ub-total-visible=2=%s; ', case when n=2 then 'PASS' else 'FAIL('||n||')' end);

  -- ══ W. WRITE-DENIAL (authenticated has no INSERT/UPDATE/DELETE policy) ══
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  wrote:=false;
  begin
    insert into public.property_documents
      (property_id,uploaded_by_occupancy_id,document_type,source,visibility_snapshot,visibility_tenancy_id,
       access_window_start,status,object_path,idempotency_key,upload_expires_at,finalisation_deadline)
    -- Otherwise fully valid (typed category, no title needed): the ONLY thing that
    -- can block it is the absent INSERT policy, so a refusal proves write-denial.
    values (pa,o_ub,'MOVE_IN_INVENTORY','RENTER_UPLOAD','SHARED',t1,current_date,'AUTHORISED',
       'p/w.pdf','idem-w-01',now()+interval '5 min',now()+interval '10 min');
    wrote:=true;
  exception when others then null; end;
  r := r || format('W1 client-cannot-INSERT=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin update public.property_documents set expires_at=current_date+365 where id=d_current; wrote:=true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.property_documents where id=d_current and expires_at=current_date+365;
    r := r || format('W2 client-cannot-UPDATE=%s; ', case when n=0 then 'PASS(0rows)' else 'FAIL' end);
  else r := r || 'W2 client-cannot-UPDATE=PASS; '; end if;

  wrote:=false;
  begin delete from public.property_documents where id=d_current; wrote:=true;
  exception when others then null; end;
  if wrote then
    select count(*) into n from public.property_documents where id=d_current;
    r := r || format('W3 client-cannot-DELETE=%s; ', case when n=1 then 'PASS(0rows)' else 'FAIL' end);
  else r := r || 'W3 client-cannot-DELETE=PASS; '; end if;

  reset role;

  -- ══ C. COUNT AGGREGATE (call it; compare to the hand-counted expectation) ══
  select document_count into n from public.viewer_visible_document_count(pa, ua);
  r := r || format('C1 count(ua)=2=%s; ', case when n=2 then 'PASS' else 'FAIL('||coalesce(n::text,'null')||')' end);
  select document_count into n from public.viewer_visible_document_count(pa, ub);
  r := r || format('C2 count(ub)=2=%s; ', case when n=2 then 'PASS' else 'FAIL('||coalesce(n::text,'null')||')' end);
  -- Non-occupant: the aggregate returns NO ROW, which the server reads as 0 (never a
  -- fabricated 0 from a fault). n stays null after INTO with no row.
  n := -1;
  select document_count into n from public.viewer_visible_document_count(pa, gen_random_uuid());
  r := r || format('C3 count(non-occupant)=absent-row=%s; ', case when n is null then 'PASS' else 'FAIL('||n||')' end);

  -- ══ P. ERASURE still reachable despite immutability (throwaway READY doc) ══
  insert into public.property_documents
    (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
     visibility_snapshot,visibility_tenancy_id,access_window_start,status,object_path,mime_type,size_bytes,
     sha256,scan_result,ready_at,idempotency_key,upload_expires_at,finalisation_deadline)
  values (pa,o_ub,t1,'MOVE_IN_INVENTORY','RENTER_UPLOAD','SHARED',t1,current_date-10,'READY',
     'p/'||pa||'/d-purge.pdf','application/pdf',1000,h64,'CLEAN',now(),'idem-purge-01',
     now()+interval '5 min',now()+interval '10 min') returning id into d_purge;
  update public.property_documents set status='PURGE_REQUESTED', purge_requested_at=now() where id=d_purge;
  update public.property_documents set status='PURGED', purged_at=now() where id=d_purge;
  r := r || 'P1 purge-path-still-reachable=PASS';

  raise exception 'SENTINEL|%', r;
end $$;

rollback;
