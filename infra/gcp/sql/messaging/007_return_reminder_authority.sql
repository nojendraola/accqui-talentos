\set ON_ERROR_STOP on
-- Hosted-unapplied. Empty authority register; no campaign, terms or audience seeded.
BEGIN;
DO $target$
BEGIN
  IF current_database() <> 'accqui_platform' OR session_user <> current_user
    OR current_user NOT IN ('accqui-platform-migrate-stg@accqui-rewards-production.iam',
      'accqui-platform-migrate-prod@accqui-rewards-production.iam')
    OR NOT EXISTS (SELECT 1 FROM accqui_runtime.schema_migrations
      WHERE migration_key = 'messaging/006_return_reminder_dispatch') THEN
    RAISE EXCEPTION 'reminder authority target mismatch' USING ERRCODE = '42501';
  END IF;
END
$target$;

-- The migration owner is the ONLY writer. Runtime cannot record or approve
-- its own input. An operator must independently review each immutable version;
-- approved_by is accountable provenance, never an authorization predicate.
CREATE TABLE accqui_runtime.return_reminder_campaign_authority (
  id uuid PRIMARY KEY,
  version text NOT NULL CHECK (version ~ '^[0-9a-f]{64}$'),
  partner_id uuid NOT NULL,
  offer_id uuid NOT NULL,
  review_id text NOT NULL CHECK (length(review_id) BETWEEN 1 AND 128),
  funding_review_id text NOT NULL CHECK (length(funding_review_id) BETWEEN 1 AND 128),
  approved_by text NOT NULL CHECK (length(approved_by) BETWEEN 1 AND 128),
  approved_at timestamptz NOT NULL,
  revoked_at timestamptz,
  window_starts_at timestamptz NOT NULL,
  window_ends_at timestamptz NOT NULL CHECK (window_ends_at > window_starts_at),
  timing jsonb NOT NULL CHECK (jsonb_typeof(timing) = 'object'
    AND jsonb_typeof(timing->'offsetsMillis') = 'array'
    AND jsonb_array_length(timing->'offsetsMillis') BETWEEN 1 AND 100),
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object'),
  UNIQUE(id, version, partner_id, offer_id),
  CHECK (revoked_at IS NULL OR revoked_at >= approved_at)
);
CREATE TABLE accqui_runtime.return_reminder_source_authority (
  id uuid PRIMARY KEY,
  version text NOT NULL CHECK (version ~ '^[0-9a-f]{64}$'),
  campaign_id uuid NOT NULL,
  campaign_version text NOT NULL,
  partner_id uuid NOT NULL,
  offer_id uuid NOT NULL,
  member_id uuid NOT NULL,
  uid text NOT NULL CHECK (length(uid) BETWEEN 1 AND 128 AND uid = btrim(uid)),
  kind text NOT NULL CHECK (kind IN ('saved_offer','business_return')),
  anchor_at timestamptz NOT NULL,
  review_id text NOT NULL CHECK (length(review_id) BETWEEN 1 AND 128),
  approved_by text NOT NULL CHECK (length(approved_by) BETWEEN 1 AND 128),
  approved_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY(campaign_id,campaign_version,partner_id,offer_id)
    REFERENCES accqui_runtime.return_reminder_campaign_authority(id,version,partner_id,offer_id),
  CHECK (revoked_at IS NULL OR revoked_at >= approved_at)
);
CREATE INDEX return_reminder_source_campaign ON accqui_runtime.return_reminder_source_authority(campaign_id);
CREATE INDEX return_reminder_source_current ON accqui_runtime.return_reminder_source_authority(id)
  WHERE revoked_at IS NULL;
CREATE TABLE accqui_runtime.return_reminder_audience_cursor (
  singleton boolean PRIMARY KEY CHECK (singleton), source_id uuid, slot integer,
  issued_page bigint NOT NULL DEFAULT 0 CHECK (issued_page >= 0)
);
INSERT INTO accqui_runtime.return_reminder_audience_cursor(singleton,source_id,slot) VALUES (true,NULL,NULL);

-- Discovery/issuance is NOT admission. No contact, grant or authority snapshot
-- is persisted here. Unknown reads, successful selection and process loss all
-- leave this exact occurrence pending. Only a matching durable 005 claim (or
-- the original reviewed expiry) removes it from retry eligibility.
CREATE TABLE accqui_runtime.return_reminder_audience_pending (
  source_id uuid NOT NULL REFERENCES accqui_runtime.return_reminder_source_authority(id),
  slot integer NOT NULL CHECK (slot BETWEEN 0 AND 99),
  selection jsonb NOT NULL CHECK (jsonb_typeof(selection) = 'object'),
  due_key text NOT NULL UNIQUE CHECK (due_key ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  last_issued_page bigint,
  completed_at timestamptz,
  PRIMARY KEY(source_id,slot)
);
CREATE INDEX return_reminder_pending_retry ON accqui_runtime.return_reminder_audience_pending(last_issued_page,source_id,slot)
  WHERE completed_at IS NULL;

CREATE FUNCTION accqui_runtime.messaging_return_reminder_authority_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $body$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.revoked_at IS NOT NULL
    OR (to_jsonb(NEW) - 'revoked_at') IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at')
    OR NEW.revoked_at IS NULL OR NEW.revoked_at < OLD.approved_at THEN
    RAISE EXCEPTION 'reminder authority immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$body$;
CREATE TRIGGER reminder_campaign_immutable BEFORE UPDATE OR DELETE
  ON accqui_runtime.return_reminder_campaign_authority FOR EACH ROW
  EXECUTE FUNCTION accqui_runtime.messaging_return_reminder_authority_guard();
CREATE TRIGGER reminder_source_immutable BEFORE UPDATE OR DELETE
  ON accqui_runtime.return_reminder_source_authority FOR EACH ROW
  EXECUTE FUNCTION accqui_runtime.messaging_return_reminder_authority_guard();

CREATE FUNCTION accqui_runtime.messaging_return_reminder_current_authority(p_selection jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $body$
  SELECT jsonb_build_object(
    'recipient',jsonb_build_object('memberId',s.member_id,'uid',s.uid),
    'source',jsonb_build_object('kind',s.kind,'id',s.id,'version',s.version,'memberId',s.member_id,
      'partnerId',s.partner_id,'offerId',s.offer_id,
      'anchorAt',to_char(s.anchor_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'status','active','eligible',true),
    'sourceApproval',jsonb_build_object('reviewId',s.review_id,'approvedBy',s.approved_by,
      'approvedAt',s.approved_at,'revokedAt',s.revoked_at,'version',s.version),
    'campaignApproval',jsonb_build_object('reviewId',c.review_id,'approvedBy',c.approved_by,
      'approvedAt',c.approved_at,'revokedAt',c.revoked_at,'version',c.version),
    'campaign',jsonb_build_object('id',c.id,'version',c.version,'partnerId',c.partner_id,'offerId',c.offer_id,
      'purpose','promotional_email','status','approved','reviewId',c.review_id,
      'funding',jsonb_build_object('status','approved','reviewId',c.funding_review_id),
      'windowStartsAt',to_char(c.window_starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'windowEndsAt',to_char(c.window_ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'timing',c.timing,'draft',c.draft))
  FROM accqui_runtime.return_reminder_source_authority s
  JOIN accqui_runtime.return_reminder_campaign_authority c ON c.id=s.campaign_id AND c.version=s.campaign_version
  WHERE s.id::text=p_selection->'source'->>'id' AND s.version=p_selection->'source'->>'version'
    AND s.kind=p_selection->'source'->>'kind' AND s.member_id::text=p_selection->'recipient'->>'memberId'
    AND s.uid=p_selection->'recipient'->>'uid' AND c.id::text=p_selection->>'campaignId'
    AND c.version=p_selection->>'campaignVersion' AND s.revoked_at IS NULL AND c.revoked_at IS NULL
    AND s.approved_at<=clock_timestamp() AND c.approved_at<=clock_timestamp()
    AND c.window_starts_at<=clock_timestamp() AND c.window_ends_at>clock_timestamp();
$body$;

-- Atomic bounded discovery + pending issuance. Cursor advancement never consumes
-- work: page loss/timeout requires no rewind. Alternate fresh/retry priority and
-- least-recently-issued order prevent unknown candidates starving later sources.
-- No lease/stealing or network await under SQL locks; 005/006 alone deduplicate
-- concurrent attempts and retain uncertain claim/provider outcomes.
CREATE FUNCTION accqui_runtime.messaging_return_reminder_audience_page(p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE cursor_row accqui_runtime.return_reminder_audience_cursor%ROWTYPE;
  scanned jsonb; selections jsonb; last_selection jsonb; candidate jsonb; occurrence_key text;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25 THEN
    RAISE EXCEPTION 'reminder page bound invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO cursor_row FROM accqui_runtime.return_reminder_audience_cursor WHERE singleton FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'reminder cursor unavailable' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('selection',q.selection,'expiresAt',q.expires_at)
    ORDER BY q.id,q.slot),'[]'::jsonb) INTO scanned FROM (
    SELECT s.id, (o.ordinality-1)::integer AS slot,
      jsonb_build_object('recipient',jsonb_build_object('memberId',s.member_id,'uid',s.uid),
        'campaignId',s.campaign_id,'campaignVersion',s.campaign_version,
        'source',jsonb_build_object('kind',s.kind,'id',s.id,'version',s.version),'slot',o.ordinality-1) AS selection,
      least(date_trunc('milliseconds',c.window_ends_at),
        greatest(date_trunc('milliseconds',c.window_starts_at),date_trunc('milliseconds',s.anchor_at)
          + o.value::double precision * interval '1 millisecond')
          + (c.timing->>'expiresAfterMillis')::double precision * interval '1 millisecond') AS expires_at
    FROM accqui_runtime.return_reminder_source_authority s
    JOIN accqui_runtime.return_reminder_campaign_authority c ON c.id=s.campaign_id AND c.version=s.campaign_version
    CROSS JOIN LATERAL jsonb_array_elements_text(c.timing->'offsetsMillis') WITH ORDINALITY o(value,ordinality)
    WHERE s.revoked_at IS NULL AND c.revoked_at IS NULL
      AND s.approved_at<=clock_timestamp() AND c.approved_at<=clock_timestamp()
      AND (cursor_row.source_id IS NULL OR (s.id,o.ordinality-1)>(cursor_row.source_id,cursor_row.slot))
      AND o.value ~ '^[0-9]{1,15}$' AND c.timing->>'expiresAfterMillis' ~ '^[0-9]{1,15}$'
      AND c.timing->>'queueDelayMillis' ~ '^[0-9]{1,15}$'
      AND greatest(c.window_starts_at,s.anchor_at + o.value::double precision * interval '1 millisecond')<=clock_timestamp()
      AND least(c.window_ends_at,greatest(c.window_starts_at,s.anchor_at + o.value::double precision * interval '1 millisecond')
        + (c.timing->>'expiresAfterMillis')::double precision * interval '1 millisecond')
        >clock_timestamp()+(c.timing->>'queueDelayMillis')::double precision*interval '1 millisecond'
    ORDER BY s.id,o.ordinality LIMIT p_limit
  ) q;
  last_selection := scanned->(jsonb_array_length(scanned)-1)->'selection';
  UPDATE accqui_runtime.return_reminder_audience_cursor
    SET source_id=(last_selection->'source'->>'id')::uuid,slot=(last_selection->>'slot')::integer,
      issued_page=issued_page+1 WHERE singleton;
  FOR candidate IN SELECT value FROM jsonb_array_elements(scanned) LOOP
    -- EXACT planReturnReminder occurrence bytes; no salt/UID/contact/new key on
    -- retry. All interpolated fields are protected UUID/digest/enum/integer.
    occurrence_key := encode(sha256(convert_to(format(
      '{"memberId":"%s","campaignId":"%s","campaignVersion":"%s","source":{"kind":"%s","id":"%s","version":"%s"},"slot":%s}',
      candidate->'selection'->'recipient'->>'memberId',candidate->'selection'->>'campaignId',
      candidate->'selection'->>'campaignVersion',candidate->'selection'->'source'->>'kind',
      candidate->'selection'->'source'->>'id',candidate->'selection'->'source'->>'version',
      candidate->'selection'->>'slot'),'UTF8')),'hex');
    INSERT INTO accqui_runtime.return_reminder_audience_pending(source_id,slot,selection,due_key,expires_at)
      VALUES ((candidate->'selection'->'source'->>'id')::uuid,(candidate->'selection'->>'slot')::integer,
        candidate->'selection',occurrence_key,(candidate->>'expiresAt')::timestamptz)
      ON CONFLICT (source_id,slot) DO NOTHING;
  END LOOP;
  -- A durable claim is the checkpoint, not a caller's success/refusal boolean.
  -- Claimed/queued/refused remain governed by 005/006; never release, resurrect
  -- or replace them. Lost claim response is NOT permission to claim a new key.
  UPDATE accqui_runtime.return_reminder_audience_pending p SET completed_at=clock_timestamp()
    FROM (
      SELECT pending.source_id,pending.slot FROM accqui_runtime.return_reminder_audience_pending pending
      JOIN accqui_runtime.return_reminder_claims claim ON claim.due_key=pending.due_key
      WHERE pending.completed_at IS NULL
        AND claim.member_id::text=pending.selection->'recipient'->>'memberId' AND claim.expires_at=pending.expires_at
      ORDER BY pending.source_id,pending.slot LIMIT p_limit
    ) acknowledged WHERE p.source_id=acknowledged.source_id AND p.slot=acknowledged.slot;
  SELECT coalesce(jsonb_agg(q.selection ORDER BY q.priority,q.last_issued_page NULLS FIRST,q.source_id,q.slot),'[]'::jsonb)
    INTO selections FROM (
    SELECT p.*, CASE WHEN (cursor_row.issued_page % 2 = 0) = (p.last_issued_page IS NULL) THEN 0 ELSE 1 END AS priority
    FROM accqui_runtime.return_reminder_audience_pending p
    JOIN accqui_runtime.return_reminder_source_authority s ON s.id=p.source_id
    JOIN accqui_runtime.return_reminder_campaign_authority c ON c.id=s.campaign_id AND c.version=s.campaign_version
    WHERE p.completed_at IS NULL AND s.revoked_at IS NULL AND c.revoked_at IS NULL
      AND s.approved_at<=clock_timestamp() AND c.approved_at<=clock_timestamp()
      AND c.window_starts_at<=clock_timestamp()
      AND p.expires_at>clock_timestamp()+(c.timing->>'queueDelayMillis')::double precision*interval '1 millisecond'
      AND c.window_ends_at>clock_timestamp()
      -- A claim committed concurrently (or beyond this page's bounded
      -- checkpoint sweep) also denies reissuance. No claim lock is taken.
      AND NOT EXISTS (SELECT 1 FROM accqui_runtime.return_reminder_claims claim WHERE claim.due_key=p.due_key
        AND claim.member_id::text=p.selection->'recipient'->>'memberId' AND claim.expires_at=p.expires_at)
    ORDER BY priority,p.last_issued_page NULLS FIRST,p.source_id,p.slot LIMIT p_limit
  ) q;
  UPDATE accqui_runtime.return_reminder_audience_pending p SET last_issued_page=cursor_row.issued_page+1
    FROM jsonb_array_elements(selections) item
    WHERE p.source_id=(item.value->'source'->>'id')::uuid AND p.slot=(item.value->>'slot')::integer;
  RETURN selections;
END
$body$;

DO $acl$
DECLARE relation text; runtime_role text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['return_reminder_campaign_authority','return_reminder_source_authority','return_reminder_audience_cursor','return_reminder_audience_pending'] LOOP
    EXECUTE format('REVOKE ALL ON accqui_runtime.%I FROM PUBLIC',relation);
    EXECUTE format('ALTER TABLE accqui_runtime.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE accqui_runtime.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY reminder_authority_owner ON accqui_runtime.%I TO %I USING (true) WITH CHECK (true)',relation,current_user);
  END LOOP;
  FOREACH runtime_role IN ARRAY ARRAY['accqui-platform-runtime-stg@accqui-rewards-production.iam',
    'accqui-platform-runtime-prod@accqui-rewards-production.iam'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=runtime_role) THEN
      EXECUTE format('REVOKE ALL ON accqui_runtime.return_reminder_audience_pending FROM %I',runtime_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION accqui_runtime.messaging_return_reminder_current_authority(jsonb), accqui_runtime.messaging_return_reminder_audience_page(integer) TO %I',runtime_role);
    END IF;
  END LOOP;
END
$acl$;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_authority_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_current_authority(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.messaging_return_reminder_audience_page(integer) FROM PUBLIC;
INSERT INTO accqui_runtime.schema_migrations(migration_key) VALUES ('messaging/007_return_reminder_authority');
COMMIT;
