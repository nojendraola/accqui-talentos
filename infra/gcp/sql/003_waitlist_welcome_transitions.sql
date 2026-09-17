\set ON_ERROR_STOP on

-- Transactional welcome-email outbox for the staging-only Cloud SQL waitlist
-- writer. The runtime can call the two definer functions but cannot read or
-- mutate the outbox table directly.

BEGIN;

CREATE TABLE IF NOT EXISTS accqui_runtime.waitlist_welcome_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  waitlist_id uuid NOT NULL REFERENCES public.waitlist(id) ON DELETE CASCADE,
  transition_kind text NOT NULL CHECK (
    transition_kind IN ('created', 'giveaway_completed')
  ),
  full_name text,
  giveaway boolean NOT NULL,
  instagram_handle text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (waitlist_id, transition_kind),
  CHECK (
    (status = 'pending' AND sent_at IS NULL)
    OR (status = 'sent' AND sent_at IS NOT NULL)
  )
);

REVOKE ALL ON TABLE accqui_runtime.waitlist_welcome_transitions FROM PUBLIC;
REVOKE ALL ON TABLE accqui_runtime.waitlist_welcome_transitions FROM
  "accqui-platform-runtime-stg@accqui-rewards-production.iam";

CREATE INDEX IF NOT EXISTS waitlist_welcome_transitions_pending_idx
  ON accqui_runtime.waitlist_welcome_transitions (created_at, id)
  WHERE status = 'pending';

CREATE OR REPLACE FUNCTION accqui_runtime.join_waitlist_with_welcome(
  p_email text,
  p_city text,
  p_source text,
  p_user_agent text,
  p_referrer text,
  p_full_name text,
  p_postcode text,
  p_address text,
  p_instagram_handle text,
  p_is_giveaway boolean
)
RETURNS TABLE (
  outcome text,
  welcome_transition_id uuid,
  welcome_full_name text,
  welcome_giveaway boolean,
  welcome_instagram_handle text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_existing_id uuid;
  v_existing_instagram_handle text;
  v_inserted_id uuid;
  v_outcome text;
BEGIN
  IF p_email IS NULL OR p_source IS NULL OR p_is_giveaway IS NULL THEN
    RAISE EXCEPTION 'required waitlist input is null' USING ERRCODE = '22004';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(pg_catalog.lower(p_email), 1095788337)
  );

  INSERT INTO public.waitlist (
    email,
    city,
    source,
    user_agent,
    referrer,
    full_name,
    postcode,
    address,
    instagram_handle,
    instagram_verification_status
  )
  VALUES (
    pg_catalog.lower(p_email),
    p_city,
    p_source,
    p_user_agent,
    p_referrer,
    CASE WHEN p_is_giveaway THEN p_full_name ELSE NULL END,
    CASE WHEN p_is_giveaway THEN p_postcode ELSE NULL END,
    CASE WHEN p_is_giveaway THEN p_address ELSE NULL END,
    CASE WHEN p_is_giveaway THEN p_instagram_handle ELSE NULL END,
    CASE WHEN p_is_giveaway THEN 'pending' ELSE NULL END
  )
  ON CONFLICT (pg_catalog.lower(email)) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NOT NULL THEN
    v_existing_id := v_inserted_id;
    v_outcome := 'created';

    INSERT INTO accqui_runtime.waitlist_welcome_transitions (
      waitlist_id,
      transition_kind,
      full_name,
      giveaway,
      instagram_handle
    ) VALUES (
      v_existing_id,
      'created',
      CASE WHEN p_is_giveaway THEN p_full_name ELSE NULL END,
      p_is_giveaway,
      CASE WHEN p_is_giveaway THEN p_instagram_handle ELSE NULL END
    )
    ON CONFLICT (waitlist_id, transition_kind) DO NOTHING;
  ELSE
    SELECT waitlist.id, waitlist.instagram_handle
    INTO v_existing_id, v_existing_instagram_handle
    FROM public.waitlist AS waitlist
    WHERE pg_catalog.lower(waitlist.email) = pg_catalog.lower(p_email)
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN QUERY SELECT
        'already_exists'::text,
        NULL::uuid,
        NULL::text,
        NULL::boolean,
        NULL::text;
      RETURN;
    END IF;

    v_outcome := 'already_exists';

    IF p_is_giveaway THEN
      UPDATE public.waitlist AS waitlist
      SET
        full_name = COALESCE(waitlist.full_name, p_full_name),
        postcode = COALESCE(waitlist.postcode, p_postcode),
        address = COALESCE(waitlist.address, p_address),
        instagram_handle = COALESCE(
          waitlist.instagram_handle,
          p_instagram_handle
        ),
        instagram_verification_status = CASE
          WHEN waitlist.instagram_handle IS NULL
            AND p_instagram_handle IS NOT NULL
            THEN 'pending'
          ELSE waitlist.instagram_verification_status
        END
      WHERE waitlist.id = v_existing_id
      AND (
        (waitlist.full_name IS NULL AND p_full_name IS NOT NULL)
        OR (waitlist.postcode IS NULL AND p_postcode IS NOT NULL)
        OR (waitlist.address IS NULL AND p_address IS NOT NULL)
        OR (
          waitlist.instagram_handle IS NULL
          AND p_instagram_handle IS NOT NULL
        )
      );

      IF v_existing_instagram_handle IS NULL
        AND p_instagram_handle IS NOT NULL
      THEN
        v_outcome := 'giveaway_completed';
        INSERT INTO accqui_runtime.waitlist_welcome_transitions (
          waitlist_id,
          transition_kind,
          full_name,
          giveaway,
          instagram_handle
        )
        SELECT
          waitlist.id,
          'giveaway_completed',
          waitlist.full_name,
          true,
          waitlist.instagram_handle
        FROM public.waitlist AS waitlist
        WHERE waitlist.id = v_existing_id
        ON CONFLICT (waitlist_id, transition_kind) DO NOTHING;
      END IF;
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    v_outcome,
    transition.id,
    transition.full_name,
    transition.giveaway,
    transition.instagram_handle
  FROM accqui_runtime.waitlist_welcome_transitions AS transition
  WHERE transition.waitlist_id = v_existing_id
    AND transition.status = 'pending'
  ORDER BY transition.created_at, transition.id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      v_outcome,
      NULL::uuid,
      NULL::text,
      NULL::boolean,
      NULL::text;
  END IF;
END
$function$;

CREATE OR REPLACE FUNCTION accqui_runtime.complete_waitlist_welcome(
  p_transition_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  UPDATE accqui_runtime.waitlist_welcome_transitions AS transition
  SET status = 'sent', sent_at = pg_catalog.now()
  WHERE transition.id = p_transition_id
    AND transition.status = 'pending';

  IF FOUND THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM accqui_runtime.waitlist_welcome_transitions AS transition
    WHERE transition.id = p_transition_id
      AND transition.status = 'sent'
  );
END
$function$;

REVOKE ALL ON FUNCTION accqui_runtime.join_waitlist_with_welcome(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  boolean
) FROM PUBLIC;
REVOKE ALL ON FUNCTION accqui_runtime.complete_waitlist_welcome(uuid)
  FROM PUBLIC;

-- Once the transactional outbox exists, the runtime must not retain a second
-- mutation path that can create a waitlist row without its welcome transition.
REVOKE EXECUTE ON FUNCTION accqui_runtime.join_waitlist(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  boolean
) FROM "accqui-platform-runtime-stg@accqui-rewards-production.iam";

GRANT EXECUTE ON FUNCTION accqui_runtime.join_waitlist_with_welcome(
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  boolean
) TO "accqui-platform-runtime-stg@accqui-rewards-production.iam";
GRANT EXECUTE ON FUNCTION accqui_runtime.complete_waitlist_welcome(uuid)
  TO "accqui-platform-runtime-stg@accqui-rewards-production.iam";

INSERT INTO accqui_runtime.schema_migrations (migration_key)
VALUES ('003_waitlist_welcome_transitions')
ON CONFLICT (migration_key) DO NOTHING;

COMMIT;
