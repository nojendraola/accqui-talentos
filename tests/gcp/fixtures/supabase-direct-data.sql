-- PostgreSQL database dump
\restrict fixture_guard
SET statement_timeout = 0;
SET session_replication_role = replica;
SET row_security = off;
INSERT INTO "public"."profiles" VALUES ('00000000-0000-4000-8000-000000000001', 'private fixture value');
SELECT pg_catalog.setval('"public"."profiles_sequence"', 1, true);
\unrestrict fixture_guard
-- PostgreSQL database dump complete
