-- scripts/verify-0044-visibility-scope.sql
-- Post-apply BEHAVIOURAL verification for 0044 (SHARED tenancy scope). Requires the
-- full chain through 0044 applied, and >=3 auth.users. One rolled-back transaction.
--
-- THE FIX IT PROVES: a SHARED document scoped to tenancy t1 with an OPEN window is
-- visible to t1 occupants who overlap, but NOT to a later occupant of a DIFFERENT
-- tenancy t2 — even though an open window overlaps them by time. Time alone is not a
-- household boundary; the tenancy scope is.

begin;

do $$
declare
  ua uuid; ub uuid; uc uuid;
  pa uuid; pb uuid; t1 uuid; t2 uuid; tb uuid;
  o_ua uuid; o_ub uuid; o_uc uuid;
  d_open uuid; d_win uuid;
  n int; wrote boolean; r text := '';
  h64 text := repeat('a', 64);
begin
  select id into ua from auth.users order by created_at limit 1;
  select id into ub from auth.users order by created_at offset 1 limit 1;
  select id into uc from auth.users order by created_at offset 2 limit 1;
  if ua is null or ub is null or uc is null then
    raise exception 'SENTINEL|SKIPPED: needs at least 3 auth.users';
  end if;

  -- ── Grants + security posture ──
  r := r || format('G1 shared-predicate(4-arg)-authenticated=%s; ',
    case when has_function_privilege('authenticated',
      'public.can_view_shared_document(uuid,uuid,date,date)','execute') then 'PASS' else 'FAIL' end);
  r := r || format('G2 authorize(22-arg)-NOT-authenticated=%s; ',
    case when has_function_privilege('authenticated',
      'public.authorize_property_document(uuid,uuid,uuid,uuid,text,text,text,text,uuid,uuid,date,date,date,text,text,bigint,text,uuid,timestamptz,timestamptz,integer,bigint)',
      'execute') then 'FAIL' else 'PASS' end);
  r := r || format('G3 authorize-is-INVOKER=%s; ',
    case when (select bool_and(not prosecdef) from pg_proc where proname='authorize_property_document') then 'PASS' else 'FAIL' end);
  r := r || format('G4 shared-predicate-is-DEFINER=%s; ',
    case when (select bool_and(prosecdef) from pg_proc where proname='can_view_shared_document') then 'PASS' else 'FAIL' end);
  r := r || format('G5 count-is-INVOKER=%s; ',
    case when (select bool_and(not prosecdef) from pg_proc where proname='viewer_visible_document_count') then 'PASS' else 'FAIL' end);

  -- ── Fixtures: ONE property, TWO tenancies (t1 continuing, t2 later/unrelated) ──
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
    values ('9 Scope St','9 Scope St','LS61AA','ENGLAND',ua) returning id into pa;
  insert into public.tenancies (property_id,status,starts_on) values (pa,'ACTIVE',current_date-100) returning id into t1;
  insert into public.tenancies (property_id,status,starts_on) values (pa,'ACTIVE',current_date-10) returning id into t2;
  -- A second property, for the property-match FK test.
  insert into public.properties (normalized_address,address_line1,postcode,jurisdiction,created_by)
    values ('10 Other St','10 Other St','LS61AA','ENGLAND',ua) returning id into pb;
  insert into public.tenancies (property_id,status,starts_on) values (pb,'ACTIVE',current_date-100) returning id into tb;

  insert into public.property_occupancies (property_id,user_id,tenancy_id,status,can_manage,starts_on,ends_on,occupancy_source)
    values (pa,ua,t1,'ACTIVE',true,current_date-100,null,'SELF_CREATED') returning id into o_ua;   -- t1 uploader
  insert into public.property_occupancies (property_id,user_id,tenancy_id,status,can_manage,starts_on,ends_on,occupancy_source)
    values (pa,ub,t1,'ENDED',false,current_date-100,current_date-40,'INVITATION') returning id into o_ub; -- t1 former, overlaps
  insert into public.property_occupancies (property_id,user_id,tenancy_id,status,can_manage,starts_on,ends_on,occupancy_source)
    values (pa,uc,t2,'ACTIVE',false,current_date-10,null,'INVITATION') returning id into o_uc;      -- t2 later, unrelated
  r := r || 'F0 fixtures(t1 continuing, t2 later)=PASS; ';

  -- SHARED, scoped to t1, OPEN window (start -100, no end).
  insert into public.property_documents (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
    visibility_snapshot,visibility_tenancy_id,access_window_start,access_window_end,status,object_path,
    mime_type,size_bytes,sha256,scan_result,ready_at,idempotency_key,upload_expires_at,finalisation_deadline)
   values (pa,o_ua,t1,'TENANCY_AGREEMENT','RENTER_UPLOAD','SHARED',t1,current_date-100,null,'READY',
    'p/'||pa||'/d-open.pdf','application/pdf',1000,h64,'CLEAN',now(),'idem-open',now()+interval '5 min',now()+interval '10 min')
   returning id into d_open;

  -- ── E. Immutability: the pinned scope cannot change ──
  wrote:=false;
  begin update public.property_documents set visibility_tenancy_id=t2 where id=d_open; wrote:=true; exception when others then null; end;
  r := r || format('E1 scope-immutable=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ── C. Constraints reject invalid writes ──
  wrote:=false;
  begin insert into public.property_documents (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
      visibility_snapshot,visibility_tenancy_id,access_window_start,status,object_path,idempotency_key,upload_expires_at,finalisation_deadline)
     values (pa,o_ua,t1,'OTHER','RENTER_UPLOAD','SHARED',null,current_date-100,'AUTHORISED','p/x1.pdf','idem-x1',now(),now());
    wrote:=true; exception when others then null; end;
  r := r || format('C1 SHARED-without-scope-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  wrote:=false;
  begin insert into public.property_documents (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,
      visibility_snapshot,visibility_tenancy_id,access_window_start,status,object_path,idempotency_key,upload_expires_at,finalisation_deadline)
     values (pa,o_ua,t1,'OTHER','RENTER_UPLOAD','SHARED',tb,current_date-100,'AUTHORISED','p/x2.pdf','idem-x2',now(),now());
    wrote:=true; exception when others then null; end;
  r := r || format('C2 scope-from-OTHER-property-REJECTED=%s; ', case when wrote then 'FAIL' else 'PASS' end);

  -- ── F. Runtime RLS — the tenancy-scoped predicate ──
  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  select count(*) into n from public.property_documents where id=d_open;
  r := r || format('F1 t1-uploader-SEES=%s; ', case when n=1 then 'PASS' else 'FAIL('||n||')' end);

  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  select count(*) into n from public.property_documents where id=d_open;
  r := r || format('F2 t1-former-overlap-SEES=%s; ', case when n=1 then 'PASS' else 'FAIL('||n||')' end);

  -- THE FIX: uc is a LATER, DIFFERENT-tenancy occupant. The OPEN window overlaps them
  -- by time, but the tenancy scope (t1 <> t2) DENIES — no cross-household inheritance.
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  select count(*) into n from public.property_documents where id=d_open;
  r := r || format('F3 t2-later-open-window-DENIED=%s; ', case when n=0 then 'PASS' else 'FAIL('||n||') LEAK' end);

  reset role;

  -- ── Count parity: same predicate ──
  select document_count into n from public.viewer_visible_document_count(pa, ua);
  r := r || format('C3 count(t1 uploader)=1=%s; ', case when n=1 then 'PASS' else 'FAIL('||coalesce(n::text,'null')||')' end);
  n := -1;
  select document_count into n from public.viewer_visible_document_count(pa, uc);
  r := r || format('C4 count(t2 later)=absent/0=%s', case when n is null then 'PASS' else 'FAIL('||n||')' end);

  raise exception 'SENTINEL|%', r;
end $$;

rollback;
