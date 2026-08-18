-- scripts/verify-0043-documents-authorize.sql
-- Post-apply BEHAVIOURAL verification for migration 0043 (the three race-safe
-- document functions). Requires 0027–0031, 0042 AND 0043 applied, and >=1 auth.user.
--
-- WHY THIS EXISTS. The Vitest suite stubs these RPCs to canned outcomes (it cannot
-- reach the DB), so the advisory-lock/quota/idempotency/CAS logic INSIDE the SQL is
-- unproven by it. This script CALLS the functions and asserts their outcomes.
--
-- CONCURRENCY NOTE. The advisory-lock SERIALISATION under genuinely parallel
-- connections needs a multi-connection harness (mirror scripts/verify-0040-
-- concurrent.sh: N parallel psql clients authorising at the ceiling, asserting
-- exactly one CREATED and the rest QUOTA/REPLAYED). That is a shell harness and is
-- POST-APPLY PENDING; this single-connection script proves the per-call logic.
--
-- SAFE: one rolled-back transaction ending in `raise exception 'SENTINEL|...'`.

begin;

do $$
declare
  ua uuid; pa uuid; t1 uuid; o_a uuid;
  d1 uuid; d2 uuid; d3 uuid; d3b uuid; d4 uuid;
  res jsonb; r text := '';
  h64 text := repeat('a', 64);
  win date := current_date - 30;
begin
  select id into ua from auth.users order by created_at limit 1;
  if ua is null then raise exception 'SENTINEL|SKIPPED: needs an auth.user'; end if;

  insert into public.properties (normalized_address, address_line1, postcode, jurisdiction, created_by)
    values ('1 Auth St', '1 Auth St', 'LS61AA', 'ENGLAND', ua) returning id into pa;
  insert into public.tenancies (property_id, status, starts_on) values (pa, 'ACTIVE', win) returning id into t1;
  insert into public.property_occupancies
    (property_id, user_id, tenancy_id, status, can_manage, starts_on, occupancy_source)
    values (pa, ua, t1, 'ACTIVE', true, win, 'SELF_CREATED') returning id into o_a;

  -- ── authorize: CREATED / REPLAYED / QUOTA_ACTIVE (ceiling) / QUOTA_TOTAL ──
  d1 := gen_random_uuid();
  res := public.authorize_property_document(d1, pa, o_a, t1, 'TENANCY_AGREEMENT', null, 'RENTER_UPLOAD',
    'SHARED', t1, null, win, null, null, 'properties/'||pa||'/documents/'||d1||'/original.pdf',
    'application/pdf', 1000, 'idem-a-01', null, now()+interval '5 min', now()+interval '10 min', 2, 1000000);
  r := r || format('A1 CREATED=%s; ', case when res->>'outcome' = 'CREATED' then 'PASS' else 'FAIL('||(res->>'outcome')||')' end);

  res := public.authorize_property_document(gen_random_uuid(), pa, o_a, t1, 'TENANCY_AGREEMENT', null,
    'RENTER_UPLOAD', 'SHARED', t1, null, win, null, null, 'properties/'||pa||'/documents/dup/original.pdf',
    'application/pdf', 1000, 'idem-a-01', null, now()+interval '5 min', now()+interval '10 min', 2, 1000000);
  r := r || format('A2 REPLAYED(same key)=%s; ', case when res->>'outcome' = 'REPLAYED' then 'PASS' else 'FAIL('||(res->>'outcome')||')' end);

  d2 := gen_random_uuid();
  res := public.authorize_property_document(d2, pa, o_a, t1, 'DEPOSIT_CERTIFICATE', null, 'RENTER_UPLOAD',
    'SHARED', t1, null, win, null, null, 'properties/'||pa||'/documents/'||d2||'/original.pdf',
    'application/pdf', 1000, 'idem-a-02', null, now()+interval '5 min', now()+interval '10 min', 2, 1000000);
  r := r || format('A3 second CREATED=%s; ', case when res->>'outcome' = 'CREATED' then 'PASS' else 'FAIL' end);

  -- 2 active, max_active=2 → the third is refused at the '>=' boundary.
  res := public.authorize_property_document(gen_random_uuid(), pa, o_a, t1, 'OTHER', 'x', 'RENTER_UPLOAD',
    'SHARED', t1, null, win, null, null, 'properties/'||pa||'/documents/over/original.pdf',
    'application/pdf', 1000, 'idem-a-03', null, now()+interval '5 min', now()+interval '10 min', 2, 1000000);
  r := r || format('A4 QUOTA_ACTIVE at ceiling=%s; ', case when res->>'outcome' = 'QUOTA_ACTIVE' then 'PASS' else 'FAIL('||(res->>'outcome')||')' end);

  -- 2000 declared used; declaring 5000 more against a 3000 total → refused.
  res := public.authorize_property_document(gen_random_uuid(), pa, o_a, t1, 'OTHER', 'x', 'RENTER_UPLOAD',
    'SHARED', t1, null, win, null, null, 'properties/'||pa||'/documents/big/original.pdf',
    'application/pdf', 5000, 'idem-a-04', null, now()+interval '5 min', now()+interval '10 min', 100, 3000);
  r := r || format('A5 QUOTA_TOTAL=%s; ', case when res->>'outcome' = 'QUOTA_TOTAL' then 'PASS' else 'FAIL('||(res->>'outcome')||')' end);

  -- ── finalize: COMMITTED then idempotent ALREADY_FINALISED ──
  res := public.finalize_property_document(d1, 1000, h64, 'application/pdf', 1000000);
  r := r || format('F1 COMMITTED=%s; ', case when res->>'outcome' = 'COMMITTED' then 'PASS' else 'FAIL('||(res->>'outcome')||')' end);
  res := public.finalize_property_document(d1, 1000, h64, 'application/pdf', 1000000);
  r := r || format('F2 idempotent ALREADY_FINALISED=%s; ', case when res->>'outcome' = 'ALREADY_FINALISED' then 'PASS' else 'FAIL' end);

  -- ── promote: SCANNING → READY ──
  update public.property_documents set status = 'SCANNING', scan_result = 'PENDING' where id = d1;
  res := public.promote_property_document(d1);
  r := r || format('P1 promote READY=%s; ', case when res->>'outcome' = 'READY' then 'PASS' else 'FAIL('||(res->>'outcome')||')' end);

  -- ── promote SUPERSEDE_STALE: a replacement whose original is already superseded ──
  d3 := gen_random_uuid(); d3b := gen_random_uuid(); d4 := gen_random_uuid();
  insert into public.property_documents (id, property_id, uploaded_by_occupancy_id, tenancy_id, document_type,
    source, visibility_snapshot, visibility_tenancy_id, access_window_start, status, object_path, mime_type, size_bytes, sha256,
    scan_result, ready_at, idempotency_key, upload_expires_at, finalisation_deadline)
   values (d3, pa, o_a, t1, 'ELECTRICAL_SAFETY_REPORT', 'RENTER_UPLOAD', 'SHARED', t1, win, 'READY',
    'properties/'||pa||'/documents/'||d3||'/original.pdf', 'application/pdf', 1000, h64, 'CLEAN', now(),
    'idem-doc-d3', now()+interval '5 min', now()+interval '10 min');
  insert into public.property_documents (id, property_id, uploaded_by_occupancy_id, tenancy_id, document_type,
    source, visibility_snapshot, visibility_tenancy_id, access_window_start, status, object_path, mime_type, size_bytes, sha256,
    scan_result, ready_at, idempotency_key, upload_expires_at, finalisation_deadline)
   values (d3b, pa, o_a, t1, 'ELECTRICAL_SAFETY_REPORT', 'RENTER_UPLOAD', 'SHARED', t1, win, 'READY',
    'properties/'||pa||'/documents/'||d3b||'/original.pdf', 'application/pdf', 1000, h64, 'CLEAN', now(),
    'idem-d3b', now()+interval '5 min', now()+interval '10 min');
  -- d3 is already superseded by d3b.
  update public.property_documents set superseded_by_document_id = d3b, superseded_at = now() where id = d3;
  -- d4 is a SCANNING replacement that ALSO claims to supersede d3 (stale).
  insert into public.property_documents (id, property_id, uploaded_by_occupancy_id, tenancy_id, document_type,
    source, visibility_snapshot, visibility_tenancy_id, access_window_start, status, object_path, mime_type, size_bytes, sha256,
    scan_result, supersedes_document_id, idempotency_key, upload_expires_at, finalisation_deadline)
   values (d4, pa, o_a, t1, 'ELECTRICAL_SAFETY_REPORT', 'RENTER_UPLOAD', 'SHARED', t1, win, 'SCANNING',
    'properties/'||pa||'/documents/'||d4||'/original.pdf', 'application/pdf', 1000, h64, 'PENDING', d3,
    'idem-doc-d4', now()+interval '5 min', now()+interval '10 min');
  res := public.promote_property_document(d4);
  r := r || format('P2 SUPERSEDE_STALE=%s; ', case when res->>'outcome' = 'SUPERSEDE_STALE' then 'PASS' else 'FAIL('||(res->>'outcome')||')' end);
  -- d4 must NOT have become READY (no second current version).
  r := r || format('P3 stale replacement not READY=%s', case when (select status from public.property_documents where id = d4) = 'SCANNING' then 'PASS' else 'FAIL' end);

  raise exception 'SENTINEL|%', r;
end $$;

rollback;
