-- Events ticketing — 016: the PRODUCTION trust domain.
--
-- 007 and 010 allowed exactly one trust domain, DEVELOPMENT, and said a
-- production domain would be a migration of its own. This is that migration.
-- It adds PRODUCTION as a second allowed value; it does not loosen anything
-- else.
--
-- Every row stays internally consistent. A key, a ticket and a pack say which
-- domain they belong to in two places (the column, and the key id or the
-- credential or the document), and the two must agree:
--
--   DEVELOPMENT  key id dev-<16 hex>   credential ACQT1.DEV.…   pack trustDomain DEVELOPMENT
--   PRODUCTION   key id prd-<16 hex>   credential ACQT1.PRD.…   pack trustDomain PRODUCTION
--
-- Which domain a deployment issues in is decided by its configuration
-- (EVENTS_TICKET_TRUST_DOMAIN, production deployments only), not by this file.
-- Existing rows are all DEVELOPMENT and satisfy every new constraint.
--
-- Forward-only in practice: once a PRODUCTION ticket exists, restoring the
-- DEVELOPMENT-only constraints would fail, and should.

begin;

alter table ticketing.ticket_signing_keys
  drop constraint signing_key_id_shape,
  drop constraint signing_key_domain,
  add constraint signing_key_domain check (trust_domain in ('DEVELOPMENT', 'PRODUCTION')),
  add constraint signing_key_id_shape check (
    (trust_domain = 'DEVELOPMENT' and key_id ~ '^dev-[0-9a-f]{16}$')
    or (trust_domain = 'PRODUCTION' and key_id ~ '^prd-[0-9a-f]{16}$'));

alter table ticketing.ticket_issuances
  drop constraint issuance_domain,
  add constraint issuance_domain check (trust_domain in ('DEVELOPMENT', 'PRODUCTION'));

alter table ticketing.tickets
  drop constraint ticket_domain,
  drop constraint ticket_credential_shape,
  add constraint ticket_domain check (trust_domain in ('DEVELOPMENT', 'PRODUCTION')),
  add constraint ticket_credential_shape check (
    char_length(credential) <= 256
    and ((trust_domain = 'DEVELOPMENT' and credential ~ '^ACQT1\.DEV\.')
      or (trust_domain = 'PRODUCTION' and credential ~ '^ACQT1\.PRD\.')));

alter table ticketing.scanner_packs
  drop constraint scanner_pack_domain,
  drop constraint scanner_pack_doc,
  add constraint scanner_pack_domain check (trust_domain in ('DEVELOPMENT', 'PRODUCTION')),
  add constraint scanner_pack_doc check (
    jsonb_typeof(document) = 'object'
    and document ->> 'format' = 'ACQP1'
    and document ->> 'trustDomain' = trust_domain);

commit;
