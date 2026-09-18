-- PostgreSQL database dump
\restrict fixture_guard

SET statement_timeout = 0;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
COMMENT ON EXTENSION pg_net IS 'provider component';

CREATE TABLE "public"."profiles" (
  "id" uuid NOT NULL,
  "display_name" text
);

CREATE FUNCTION "public"."fixture_function"("input_id" uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  -- Privileged-looking text inside a function body is application code.
  PERFORM 'ALTER DEFAULT PRIVILEGES FOR ROLE should_not_be_parsed';
  RETURN 'auth.users is rewritten inside stored application code';
END
$function$;

ALTER TABLE ONLY "public"."profiles"
  ADD CONSTRAINT "profiles_identity_fk" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

CREATE POLICY "profiles_read_own" ON "public"."profiles"
  FOR SELECT TO authenticated
  USING ((auth.uid() = id));

ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."profiles" FORCE ROW LEVEL SECURITY;

CREATE TRIGGER "profiles_fixture_trigger"
  BEFORE UPDATE ON "public"."profiles"
  FOR EACH ROW EXECUTE FUNCTION "public"."fixture_function"(NEW.id);

ALTER TABLE "public"."profiles" OWNER TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO authenticated;
GRANT authenticated TO postgres;

CREATE EVENT TRIGGER issue_pg_net_access
  ON ddl_command_end
  EXECUTE FUNCTION extensions.grant_pg_net_access();

\unrestrict fixture_guard
-- PostgreSQL database dump complete
