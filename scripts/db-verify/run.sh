#!/usr/bin/env bash
# Disposable local Documents DB verification. Spins up a throwaway Postgres in Docker,
# applies the foundation + 0042→0043→0044, and proves the SQL/RLS/grants/concurrency.
# NEVER touches a remote project. Idempotent: removes any prior container first.
set -uo pipefail
cd "$(dirname "$0")/../.."
CTR="accqui-docverify"
IMG="postgres:16-alpine"
FAILED=0

log() { printf '\n\033[1m%s\033[0m\n' "$*"; }
psql_file() { docker exec -i "$CTR" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -q < "$1"; }
psql_c()    { docker exec -i "$CTR" psql -U postgres -d postgres -t -A -c "$1"; }

cleanup() { docker rm -f "$CTR" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

log "Starting disposable Postgres ($IMG)…"
docker run -d --name "$CTR" -e POSTGRES_PASSWORD=verify "$IMG" >/dev/null
# pg_isready can report ready before the socket actually accepts — wait on a real query.
for _ in $(seq 1 60); do docker exec "$CTR" psql -U postgres -d postgres -c 'select 1' >/dev/null 2>&1 && break; sleep 0.5; done

log "Applying foundation + migrations 0042 → 0043 → 0044…"
for f in scripts/db-verify/00-foundation.sql \
         supabase/migrations/0042_property_documents.sql \
         supabase/migrations/0043_property_documents_authorize.sql \
         supabase/migrations/0044_property_documents_visibility_scope.sql; do
  if psql_file "$f"; then echo "  ✓ applied $(basename "$f")"; else echo "  ✗ FAILED $(basename "$f")"; FAILED=1; fi
done

log "Seeding 3 auth.users…"
psql_c "insert into auth.users (id) select gen_random_uuid() from generate_series(1,3);" >/dev/null

run_verify() {
  local out; out=$(docker exec -i "$CTR" psql -U postgres -d postgres 2>&1 < "$1" | grep -oE 'SENTINEL\|.*' | head -1)
  echo "  $1"
  echo "    ${out:-<no SENTINEL — script error>}"
  if [[ "$out" == *FAIL* || -z "$out" ]]; then FAILED=1; fi
}
log "Behavioural verification (RLS admit/deny, grants, immutability, outcomes):"
run_verify scripts/verify-0042-documents.sql
run_verify scripts/verify-0043-documents-authorize.sql
run_verify scripts/verify-0044-visibility-scope.sql

log "Concurrency: 8 parallel authorisations at a quota ceiling of 1…"
PROP=$(psql_c "with x as (insert into public.properties (created_by) select id from auth.users limit 1 returning id) select id from x;")
UA=$(psql_c "select id from auth.users order by created_at limit 1;")
TEN=$(psql_c "with x as (insert into public.tenancies (property_id,status,starts_on) values ('$PROP','ACTIVE',current_date-100) returning id) select id from x;")
OCC=$(psql_c "with x as (insert into public.property_occupancies (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source) values ('$PROP','$UA','$TEN','ACTIVE',true,current_date-100,'SELF_CREATED') returning id) select id from x;")
CREATED_FILE=$(mktemp)
for i in $(seq 1 8); do
  ( psql_c "select public.authorize_property_document(gen_random_uuid(),'$PROP','$OCC','$TEN','OTHER','t','RENTER_UPLOAD','SHARED','$TEN',null,current_date-100,null,null,'p/'||gen_random_uuid()||'.pdf','application/pdf',100,'ckey-conc-$i',null,now()+interval '5 min',now()+interval '10 min',1,100000000)->>'outcome';" >> "$CREATED_FILE" ) &
done
wait
NCREATED=$(grep -c CREATED "$CREATED_FILE")
NQUOTA=$(grep -c QUOTA_ACTIVE "$CREATED_FILE")
echo "  CREATED=$NCREATED  QUOTA_ACTIVE=$NQUOTA (of 8)"
if [[ "$NCREATED" == "1" ]]; then echo "  ✓ advisory lock held the ceiling (exactly one CREATED)"; else echo "  ✗ QUOTA BYPASS: $NCREATED created"; FAILED=1; fi
rm -f "$CREATED_FILE"

log "Idempotent retry: same key twice → REPLAYED…"
K="ckey-idem-01"; DID=$(psql_c "select gen_random_uuid();")
O1=$(psql_c "select public.authorize_property_document('$DID','$PROP','$OCC','$TEN','OTHER','t','RENTER_UPLOAD','SHARED','$TEN',null,current_date-100,null,null,'p/idem1.pdf','application/pdf',100,'$K',null,now()+interval '5 min',now()+interval '10 min',100,100000000)->>'outcome';")
O2=$(psql_c "select public.authorize_property_document(gen_random_uuid(),'$PROP','$OCC','$TEN','OTHER','t','RENTER_UPLOAD','SHARED','$TEN',null,current_date-100,null,null,'p/idem2.pdf','application/pdf',100,'$K',null,now()+interval '5 min',now()+interval '10 min',100,100000000)->>'outcome';")
echo "  first=$O1  second=$O2"
if [[ "$O1" == "CREATED" && "$O2" == "REPLAYED" ]]; then echo "  ✓ idempotent"; else echo "  ✗ idempotency broke"; FAILED=1; fi

log "Concurrent supersession: two replacements of one original, promoted in parallel…"
D0=$(psql_c "with x as (insert into public.property_documents (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,visibility_snapshot,visibility_tenancy_id,access_window_start,status,object_path,mime_type,size_bytes,sha256,scan_result,ready_at,idempotency_key,upload_expires_at,finalisation_deadline) values ('$PROP','$OCC','$TEN','DEPOSIT_CERTIFICATE','RENTER_UPLOAD','SHARED','$TEN',current_date-100,'READY','p/d0.pdf','application/pdf',100,repeat('a',64),'CLEAN',now(),'skey-doc-d0',now()+interval '5 min',now()+interval '10 min') returning id) select id from x;")
R1=$(psql_c "with x as (insert into public.property_documents (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,visibility_snapshot,visibility_tenancy_id,access_window_start,status,object_path,mime_type,size_bytes,sha256,scan_result,supersedes_document_id,idempotency_key,upload_expires_at,finalisation_deadline) values ('$PROP','$OCC','$TEN','DEPOSIT_CERTIFICATE','RENTER_UPLOAD','SHARED','$TEN',current_date-100,'SCANNING','p/r1.pdf','application/pdf',100,repeat('a',64),'PENDING','$D0','skey-doc-r1',now()+interval '5 min',now()+interval '10 min') returning id) select id from x;")
R2=$(psql_c "with x as (insert into public.property_documents (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,visibility_snapshot,visibility_tenancy_id,access_window_start,status,object_path,mime_type,size_bytes,sha256,scan_result,supersedes_document_id,idempotency_key,upload_expires_at,finalisation_deadline) values ('$PROP','$OCC','$TEN','DEPOSIT_CERTIFICATE','RENTER_UPLOAD','SHARED','$TEN',current_date-100,'SCANNING','p/r2.pdf','application/pdf',100,repeat('a',64),'PENDING','$D0','skey-doc-r2',now()+interval '5 min',now()+interval '10 min') returning id) select id from x;")
SUP_FILE=$(mktemp)
( psql_c "select public.promote_property_document('$R1')->>'outcome';" >> "$SUP_FILE" ) &
( psql_c "select public.promote_property_document('$R2')->>'outcome';" >> "$SUP_FILE" ) &
wait
NREADY=$(grep -c READY "$SUP_FILE"); NSTALE=$(grep -c SUPERSEDE_STALE "$SUP_FILE")
NCUR=$(psql_c "select count(*) from public.property_documents where supersedes_document_id='$D0' and status='READY' and superseded_by_document_id is null;")
echo "  promote outcomes: READY=$NREADY SUPERSEDE_STALE=$NSTALE ; current replacements=$NCUR"
if [[ "$NREADY" == "1" && "$NCUR" == "1" ]]; then echo "  ✓ exactly one current replacement (no double-current)"; else echo "  ✗ concurrent supersession created $NCUR current"; FAILED=1; fi
rm -f "$SUP_FILE"

log "EXPLAIN (ANALYZE, BUFFERS) — SHARED count predicate at representative volume:"
psql_c "insert into public.property_occupancies (property_id,user_id,tenancy_id,status,can_manage,starts_on,occupancy_source) select '$PROP','$UA','$TEN','ENDED',false,current_date-100,'INVITATION' from generate_series(1,60);" >/dev/null
psql_c "insert into public.property_documents (property_id,uploaded_by_occupancy_id,tenancy_id,document_type,source,visibility_snapshot,visibility_tenancy_id,access_window_start,status,object_path,mime_type,size_bytes,sha256,scan_result,ready_at,idempotency_key,upload_expires_at,finalisation_deadline) select '$PROP','$OCC','$TEN','DEPOSIT_CERTIFICATE','RENTER_UPLOAD','SHARED','$TEN',current_date-100,'READY','p/'||g||'.pdf','application/pdf',100,repeat('a',64),'CLEAN',now(),'ekey-doc-'||g,now()+interval '5 min',now()+interval '10 min' from generate_series(1,300) g;" >/dev/null
PLAN=$(docker exec -i "$CTR" psql -U postgres -d postgres -c "explain (analyze, buffers) select d.property_id, count(*) from public.property_documents d where d.property_id='$PROP' and d.status='READY' and d.superseded_by_document_id is null and d.visibility_snapshot='SHARED' and exists (select 1 from public.property_occupancies o where o.property_id=d.property_id and o.user_id='$UA' and o.tenancy_id=d.visibility_tenancy_id and o.status in ('ACTIVE','ENDED') and public.occupancy_period(o.starts_on,o.ends_on) && public.occupancy_period(d.access_window_start,d.access_window_end)) group by d.property_id;" 2>&1)
echo "$PLAN" | sed 's/^/  /'
# Assert the HIGH-cardinality doc side uses the 0042 index. The occupancy side is a
# small per-property set, where a seq scan is optimal — asserting an index there would
# be a false failure, so it is reported, not gated.
if echo "$PLAN" | grep -q "property_documents_current_idx"; then
  echo "  ✓ doc side uses property_documents_current_idx (0042) — 0044 needs no new index"
else echo "  ✗ doc side did NOT use property_documents_current_idx"; FAILED=1; fi
if echo "$PLAN" | grep -q "Seq Scan on property_occupancies"; then
  echo "  note: occupancy side seq-scanned (optimal at this small N; production has 0027 property/user/tenancy idx)"
else echo "  note: occupancy side used an index"; fi

log "RESULT:"
if [[ "$FAILED" == "0" ]]; then echo "  ✅ ALL DOCUMENTS DB CHECKS PASSED"; else echo "  ❌ SOME CHECKS FAILED (see above)"; fi
exit $FAILED
