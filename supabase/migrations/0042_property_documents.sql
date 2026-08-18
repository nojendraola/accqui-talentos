-- supabase/migrations/0042_property_documents.sql
-- 0042 — Tenancy Documents domain: property-scoped document store for the Move-In
-- Hub "Tenancy documents" card (Figma 194:632) and the Documents screen (194:3584).
--
-- STATUS: pending apply. Apply via the Supabase SQL editor (or MCP apply_migration)
-- AFTER the 0039 → 0040 → 0041 chain, in strict numerical order, BEFORE deploying
-- the code that reads/writes property_documents. Then regenerate
-- src/lib/supabase/types.ts and register in docs/DB_BASELINE.md. See the runbook
-- docs/architecture/documents-domain-runbook.md. Do NOT apply as a side effect.
--
-- ── WHAT THIS ADDS ─────────────────────────────────────────────────────────
--   1 table    : property_documents
--   2 buckets  : property-documents-quarantine, property-documents-clean
--                (BOTH private, ZERO storage.objects policies — signed-URL only)
--   3 functions: property_documents_guard (status machine + immutability),
--                can_view_shared_document (the FIRST household-shared read predicate),
--                viewer_visible_document_count (grouped Hub-count aggregate)
--   1 SELECT policy on property_documents (household-shared OR private-subject)
--
-- ── CTO DECISIONS ENCODED (locked) ─────────────────────────────────────────
--   • property_id is THE collaboration boundary; tenancy_id is LINEAGE ONLY and is
--     NEVER an access predicate (mirrors AGENTS.md; no getTenancyHousehold).
--   • Household-shared visibility from day one (NOT uploader-only), gated by an
--     IMMUTABLE access window pinned at creation from the authoritative household/
--     tenancy period (which may be BROADER than the uploader's own occupancy — e.g.
--     a mid-tenancy joiner uploading the whole tenancy's agreement); a viewer reads
--     a SHARED doc only when THEIR occupancy OVERLAPS that window.
--     Former occupants whose period overlaps retain access; future occupants do
--     not inherit unrelated historical documents.
--   • PRIVATE documents: the UPLOADER only in V1 (enforced by a CHECK, below).
--     Assigned-occupancy and authorised-platform-role visibility are future
--     additions — neither concept exists in this schema yet.
--   • Replacement creates a NEW immutable version (supersession lineage); it never
--     overwrites an original. Provenance is frozen at READY.
--   • Uploads land in QUARANTINE; only a successful malware scan promotes the
--     immutable original to CLEAN and transitions to READY. No download before READY.
--   • Feature ships flag-off (documentsEnabled=false) until Cloud Run identity,
--     scanner, purge execution and non-prod verification are all green.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. PRIVATE BUCKETS — quarantine (upload target) + clean (READY originals)
--
-- Both PRIVATE with ZERO storage.objects policies. With RLS on storage.objects and
-- no policy naming either bucket, the browser cannot read/list/write/delete by any
-- route other than a short-lived server-minted signed URL. Absence of a policy IS
-- the design (the property-evidence pattern, 0031). Uploads target quarantine only;
-- a READ URL is only ever minted against CLEAN, and only for a READY row.
-- ═══════════════════════════════════════════════════════════════════════════

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('property-documents-quarantine','property-documents-quarantine', false, 26214400,
     array['application/pdf','image/jpeg','image/png']),
  ('property-documents-clean','property-documents-clean', false, 26214400,
     array['application/pdf','image/jpeg','image/png'])
on conflict (id) do nothing;
-- NO storage.objects policy is created for either bucket, on purpose.

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. PROPERTY DOCUMENTS
-- ═══════════════════════════════════════════════════════════════════════════

create table public.property_documents (
  id uuid primary key default gen_random_uuid(),

  -- ── Lineage. property_id is THE boundary; tenancy_id is context, never access. ──
  property_id uuid not null
    references public.properties (id) on delete no action,
  -- The AUTHOR is an OCCUPANCY, never a bare user id: one person may occupy one
  -- property in two separate periods, and the occupancy is what survives that.
  uploaded_by_occupancy_id uuid not null
    references public.property_occupancies (id) on delete no action,
  -- Lineage/context ONLY. Recorded so a document can name the tenancy it belongs
  -- to; it is NEVER read by any access predicate (there is no getTenancyHousehold).
  tenancy_id uuid,

  -- ── What it is ──
  document_type text not null
    check (document_type in ('TENANCY_AGREEMENT','DEPOSIT_CERTIFICATE',
                             'ELECTRICAL_SAFETY_REPORT','MOVE_IN_INVENTORY','OTHER')),
  -- Display title. Required for OTHER (the catch-all needs a renter-provided name);
  -- optional for the typed categories (the type is the name).
  title text check (title is null or length(btrim(title)) between 1 and 200),
  -- RENTER-DECLARED provenance. RECEIVED_FROM_LANDLORD is the renter's word; it
  -- must NEVER be presented as Accqui having verified the landlord or the file.
  source text not null
    check (source in ('RENTER_UPLOAD','RECEIVED_FROM_LANDLORD')),

  -- ── Visibility, PINNED at insert, NO DEFAULT (fails closed) ──
  visibility_snapshot text not null
    check (visibility_snapshot in ('SHARED','PRIVATE')),
  -- The PRIVATE subject; null for SHARED. Coherence CHECK below.
  subject_occupancy_id uuid
    references public.property_occupancies (id) on delete no action,

  -- ── IMMUTABLE access window, derived SERVER-SIDE at creation from the
  --    authoritative household/tenancy period (NOT necessarily the uploader's own
  --    occupancy — a mid-tenancy joiner may pin the full tenancy's window). The DB
  --    trusts the server-derived value: it cannot itself encode which household
  --    period is authoritative, so this is a residual server trust boundary. A
  --    SHARED doc is visible to a viewer whose occupancy OVERLAPS this window. ──
  access_window_start date not null,
  access_window_end date,   -- null = open (uploader still resident)

  -- ── Document expiry (certificates). Drives the Current/Expired status label in
  --    the client; NOT an access control. ──
  expires_at date,

  status text not null default 'AUTHORISED'
    check (status in ('AUTHORISED','UPLOADED','SCANNING','READY',
                      'REJECTED','FAILED','PURGE_REQUESTED','PURGED')),

  -- ── Version / supersession lineage. Replacement = a NEW row; the old row stays
  --    (immutable) and is pointed at, never overwritten. ──
  supersedes_document_id uuid,        -- the prior version this replaces (null = original)
  superseded_by_document_id uuid,     -- the newer version (null = current)
  superseded_at timestamptz,

  -- ── Where the bytes are. SERVER-generated; never client-supplied. The same
  --    relative path is used in quarantine (pre-READY) and clean (READY). ──
  object_path text not null,

  -- ── Integrity/provenance, filled at finalisation FROM THE STORED OBJECT. ──
  mime_type text
    check (mime_type is null or mime_type in ('application/pdf','image/jpeg','image/png')),
  size_bytes bigint
    check (size_bytes is null or (size_bytes > 0 and size_bytes <= 26214400)),
  sha256 text
    check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),

  -- ── Scan (INTERNAL — never exposed on the wire). ──
  scan_result text not null default 'NONE'
    check (scan_result in ('NONE','PENDING','CLEAN','INFECTED','ERROR')),

  -- ── Idempotency ──
  idempotency_key text not null
    check (length(idempotency_key) between 8 and 128),

  -- ── Time ──
  authorised_at timestamptz not null default now(),
  upload_expires_at timestamptz not null,
  finalisation_deadline timestamptz not null,
  uploaded_at timestamptz,
  scanned_at timestamptz,
  ready_at timestamptz,
  rejected_at timestamptz,
  purge_requested_at timestamptz,
  purged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- ═══ COHERENCE ═══
  -- SHARED has no subject; PRIVATE names exactly one. No half-pinned rows.
  constraint documents_visibility_coherent check (
    (visibility_snapshot = 'SHARED' and subject_occupancy_id is null)
    or (visibility_snapshot = 'PRIVATE' and subject_occupancy_id is not null)
  ),
  -- V1: a PRIVATE document is private to its UPLOADER. Same-property (the composite
  -- FK) is not enough on its own — without this an uploader could pin the subject to
  -- ANOTHER housemate and create a document only that other person may read, a
  -- capability nobody asked for. Widening this (manager -> member private docs) is a
  -- trivial later migration; the reverse is a breaking disclosure change.
  constraint documents_private_subject_is_uploader check (
    visibility_snapshot <> 'PRIVATE'
    or subject_occupancy_id = uploaded_by_occupancy_id
  ),
  -- OTHER must carry a renter title; the typed categories may omit it.
  constraint documents_other_requires_title check (
    document_type <> 'OTHER' or (title is not null and length(btrim(title)) >= 1)
  ),
  -- READY means the verified facts exist — a READY row without them is not a
  -- document, it is an unfinished record claiming to be one.
  constraint documents_ready_is_complete check (
    status <> 'READY' or (
      sha256 is not null and mime_type is not null and size_bytes is not null
      and ready_at is not null and scan_result = 'CLEAN'
    )
  ),
  constraint documents_window_order check (
    access_window_end is null or access_window_end >= access_window_start),
  constraint documents_upload_window_ordered check (
    upload_expires_at > authorised_at
    and finalisation_deadline >= upload_expires_at),
  constraint documents_rejected_has_time check (status <> 'REJECTED' or rejected_at is not null),
  constraint documents_purged_has_time check (status <> 'PURGED' or purged_at is not null),
  -- A superseded row must carry both the pointer and the time together.
  constraint documents_supersession_coherent check (
    (superseded_by_document_id is null) = (superseded_at is null)),
  -- A document is never its own predecessor or successor. The version chain is
  -- self-referential (the two composite FKs below), which is precisely where a
  -- degenerate cycle could form; the shortest cycle — a row pointing at itself —
  -- is unrepresentable. (Longer A<->B cycles are a server invariant, not a CHECK.)
  constraint documents_no_self_supersede check (
    supersedes_document_id is distinct from id
    and superseded_by_document_id is distinct from id),

  -- ═══ STRUCTURAL LINEAGE (composite FKs — same-property is unrepresentable to
  --     violate, never merely checked). ON DELETE NO ACTION, never SET NULL. ═══
  constraint documents_id_property_uq unique (id, property_id),

  constraint documents_uploader_same_property
    foreign key (uploaded_by_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action,
  constraint documents_subject_same_property
    foreign key (subject_occupancy_id, property_id)
    references public.property_occupancies (id, property_id) on delete no action,
  -- Lineage FK: MATCH SIMPLE so a NULL tenancy_id is allowed without a special case.
  constraint documents_tenancy_same_property
    foreign key (tenancy_id, property_id)
    references public.tenancies (id, property_id) match simple on delete no action,
  -- Supersession stays within one property's version chain.
  constraint documents_supersedes_same_property
    foreign key (supersedes_document_id, property_id)
    references public.property_documents (id, property_id) on delete no action,
  constraint documents_superseded_by_same_property
    foreign key (superseded_by_document_id, property_id)
    references public.property_documents (id, property_id) on delete no action
);

-- One object path, one row. Also stops a second row pointing at bytes already
-- committed to another document.
create unique index property_documents_object_path_uq
  on public.property_documents (object_path);
-- Idempotency: one intent, one document row, scoped to the actor AND property.
create unique index property_documents_idempotency_uq
  on public.property_documents (uploaded_by_occupancy_id, property_id, idempotency_key);
-- The count aggregate reads (property_id, status); index it.
create index property_documents_property_status_idx
  on public.property_documents (property_id, status);
-- Current (non-superseded) documents per property — the list + count set.
create index property_documents_current_idx
  on public.property_documents (property_id)
  where superseded_by_document_id is null;
-- NB QUOTAS: per-file size is capped here (bucket file_size_limit + the size_bytes
-- CHECK, 25MB). The other two limits from decision 14 — max 100 ACTIVE documents and
-- 1GB TOTAL per property — are per-property AGGREGATES and are enforced in the server
-- at upload-authorisation time, NOT in this schema. Two concurrent authorisations can
-- race past either aggregate (TOCTOU); the authorise path must take a per-property
-- advisory lock (or re-check post-insert) to hold the ceiling. Tracked as a contract-
-- layer requirement, not a schema one.

-- The reaper: find stale IN-FLIGHT rows cheaply. Covers every pre-terminal state,
-- keyed on the outer finalisation_deadline, so a stuck upload (authorised, never
-- finalised) OR a stuck scan (SCANNING past deadline — scanner crashed/never
-- answered) can be found and failed CLOSED. Covering only AUTHORISED would strand
-- exactly the scanner-outage case decision 9 requires us to fail closed on.
create index property_documents_pending_idx
  on public.property_documents (status, finalisation_deadline)
  where status in ('AUTHORISED','UPLOADED','SCANNING');

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. STATUS MACHINE + PROVENANCE IMMUTABILITY (mirrors property_media_guard)
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.property_documents_guard()
returns trigger language plpgsql set search_path to '' as $function$
declare
  ok boolean := false;
begin
  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      ok := case old.status
        when 'AUTHORISED'      then new.status in ('UPLOADED','FAILED')
        when 'UPLOADED'        then new.status in ('SCANNING','FAILED')
        when 'SCANNING'        then new.status in ('READY','REJECTED','FAILED')
        -- READY never returns to a processing state (that would reopen the frozen
        -- provenance below); it may be superseded (a lineage link, not a status)
        -- and may still be erased.
        when 'READY'           then new.status in ('PURGE_REQUESTED')
        when 'REJECTED'        then new.status in ('PURGE_REQUESTED')
        when 'FAILED'          then new.status in ('PURGE_REQUESTED')
        when 'PURGE_REQUESTED' then new.status in ('PURGED')
        else false
      end;
      if not ok then
        raise exception 'illegal property_documents status transition % -> %',
          old.status, new.status using errcode = '23514';
      end if;
    end if;

    -- Provenance immutability from READY onward. Freezes what the document IS and
    -- WHO may see it, while leaving status, supersession pointers, scan/purge
    -- timestamps free so supersession and erasure still run.
    -- NB: this is a HAND-MAINTAINED column list (the 0032 lesson) — any migration
    -- adding a provenance/visibility column MUST extend it, or it is mutable after
    -- READY.
    if old.status in ('READY','PURGE_REQUESTED','PURGED') then
      if new.property_id is distinct from old.property_id
         or new.uploaded_by_occupancy_id is distinct from old.uploaded_by_occupancy_id
         or new.tenancy_id is distinct from old.tenancy_id
         or new.document_type is distinct from old.document_type
         or new.title is distinct from old.title
         or new.source is distinct from old.source
         or new.visibility_snapshot is distinct from old.visibility_snapshot
         or new.subject_occupancy_id is distinct from old.subject_occupancy_id
         or new.access_window_start is distinct from old.access_window_start
         or new.access_window_end is distinct from old.access_window_end
         or new.expires_at is distinct from old.expires_at
         or new.object_path is distinct from old.object_path
         or new.mime_type is distinct from old.mime_type
         or new.size_bytes is distinct from old.size_bytes
         or new.sha256 is distinct from old.sha256
         or new.supersedes_document_id is distinct from old.supersedes_document_id
         or new.uploaded_at is distinct from old.uploaded_at
         or new.scanned_at is distinct from old.scanned_at
         or new.ready_at is distinct from old.ready_at
         or new.authorised_at is distinct from old.authorised_at then
        raise exception 'property_documents provenance is immutable once READY'
          using errcode = '23514';
      end if;
    end if;

    new.updated_at := now();
  end if;
  return new;
end;
$function$;

create trigger property_documents_guard_trg
  before update on public.property_documents
  for each row execute function public.property_documents_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. RLS — household-shared (temporal) OR private-subject; READY only
--
-- THE FIRST household-shared read predicate in this database (0035 deliberately
-- refused to create one inside a findings migration). A SHARED document is visible
-- to a viewer whose occupancy at THIS property (ACTIVE|ENDED) OVERLAPS the pinned
-- access window — property membership ALONE is never enough (the temporal invariant,
-- AGENTS.md). PRIVATE is visible only to the pinned subject occupancy's owner. The
-- window converts through occupancy_period() — never inline date maths.
--
-- The bytes are unreachable regardless: neither bucket has a storage policy; reads
-- happen only through a short-lived server-minted signed URL against CLEAN, and only
-- for a READY row.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.can_view_shared_document(
  p_property_id uuid, p_window_start date, p_window_end date)
returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (
    select 1 from public.property_occupancies o
    where o.property_id = p_property_id
      and o.user_id = auth.uid()
      and o.status in ('ACTIVE','ENDED')
      and public.occupancy_period(o.starts_on, o.ends_on)
          && public.occupancy_period(p_window_start, p_window_end)
  );
$function$;
revoke execute on function public.can_view_shared_document(uuid, date, date)
  from public, anon;
grant execute on function public.can_view_shared_document(uuid, date, date)
  to authenticated, service_role;

alter table public.property_documents enable row level security;

create policy "household reads shared, subject reads private (READY only)"
  on public.property_documents for select
  to authenticated
  using (
    status = 'READY'
    and superseded_by_document_id is null
    and (
      (visibility_snapshot = 'SHARED'
        and public.can_view_shared_document(property_id, access_window_start, access_window_end))
      or
      (visibility_snapshot = 'PRIVATE'
        and public.owns_capture_session(subject_occupancy_id))
    )
  );
-- No INSERT/UPDATE/DELETE policy, and none should exist: every write goes through a
-- server action on the service role AFTER an in-code authority check.

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. VIEWER-VISIBLE READY COUNT — grouped aggregate for the Hub card
--
-- Computed in Postgres, GROUP BY property, returning ONLY (property_id, count) — no
-- app-memory row counting, no N+1. Counts only READY, CURRENT (non-superseded)
-- documents the viewer may see. SECURITY INVOKER (least privilege): the only caller
-- is service_role, which bypasses RLS, so this re-derives visibility explicitly for
-- the RESOLVED viewer occupancy. A read fault surfaces to the caller as READ_FAILED
-- (never a silent 0).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.viewer_visible_document_count(
  p_property_id uuid, p_viewer_user_id uuid)
returns table (property_id uuid, document_count integer)
language sql stable security invoker set search_path to '' as $function$
  -- Keyed on the viewer's USER id, not a single occupancy, so this count matches the
  -- RLS SELECT policy EXACTLY. That policy is auth.uid()-scoped: can_view_shared_document
  -- and owns_capture_session each range over ALL of the user's ACTIVE|ENDED occupancies.
  -- A person with two occupancy stints at one property must therefore count every
  -- document either stint can see, or the Hub number would undercount its own list.
  select d.property_id, count(*)::integer as document_count
  from public.property_documents d
  where d.property_id = p_property_id
    and d.status = 'READY'
    and d.superseded_by_document_id is null
    and (
      (d.visibility_snapshot = 'SHARED' and exists (
        select 1 from public.property_occupancies o
        where o.property_id = d.property_id
          and o.user_id = p_viewer_user_id
          and o.status in ('ACTIVE','ENDED')
          and public.occupancy_period(o.starts_on, o.ends_on)
              && public.occupancy_period(d.access_window_start, d.access_window_end)))
      or
      (d.visibility_snapshot = 'PRIVATE' and exists (
        select 1 from public.property_occupancies o
        where o.id = d.subject_occupancy_id
          and o.user_id = p_viewer_user_id
          and o.status in ('ACTIVE','ENDED')))
    )
  group by d.property_id;
$function$;
revoke execute on function public.viewer_visible_document_count(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.viewer_visible_document_count(uuid, uuid)
  to service_role;

commit;

-- ══ VERIFICATION (run AFTER apply — see scripts/verify-0042-documents.sql) ═══
--   select count(*) from information_schema.columns
--     where table_schema='public' and table_name='property_documents';        -- (column count)
--   select count(*) from pg_policies
--     where schemaname='public' and tablename='property_documents';           -- 1 (SELECT only)
--   select relrowsecurity from pg_class
--     where oid='public.property_documents'::regclass;                        -- t
--   select proname, prosecdef from pg_proc
--     where proname in ('can_view_shared_document','viewer_visible_document_count',
--                       'property_documents_guard');
--   select id, public from storage.buckets
--     where id like 'property-documents-%';                                   -- both public=f
--   select count(*) from pg_policy where polrelid='storage.objects'::regclass
--     and pg_get_expr(coalesce(polqual,polwithcheck),polrelid) like '%property-documents-%'; -- 0
