\set ON_ERROR_STOP on

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $roles$
BEGIN
  CREATE ROLE "accqui-platform-runtime-stg@accqui-rewards-production.iam" NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;

DO $roles$
BEGIN
  CREATE ROLE "accqui-platform-migrate-stg@accqui-rewards-production.iam" NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$roles$;

CREATE TABLE public.waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  source text NOT NULL DEFAULT 'signup-cta',
  user_agent text,
  referrer text,
  created_at timestamptz NOT NULL DEFAULT now(),
  city text,
  full_name text,
  address text,
  postcode text,
  instagram_handle text,
  instagram_verification_status text,
  CONSTRAINT waitlist_full_name_length
    CHECK (full_name IS NULL OR char_length(full_name) BETWEEN 1 AND 120),
  CONSTRAINT waitlist_address_length
    CHECK (address IS NULL OR char_length(address) BETWEEN 1 AND 400),
  CONSTRAINT waitlist_postcode_format
    CHECK (
      postcode IS NULL
      OR postcode ~ '^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$'
    ),
  CONSTRAINT waitlist_instagram_handle_format
    CHECK (
      instagram_handle IS NULL
      OR instagram_handle ~ '^[a-z0-9._]{1,30}$'
    ),
  CONSTRAINT waitlist_instagram_status_coherent
    CHECK (
      (instagram_handle IS NULL AND instagram_verification_status IS NULL)
      OR (
        instagram_handle IS NOT NULL
        AND instagram_verification_status IN ('pending', 'verified', 'rejected')
      )
    )
);

CREATE UNIQUE INDEX waitlist_email_unique
  ON public.waitlist (lower(email));

ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;
