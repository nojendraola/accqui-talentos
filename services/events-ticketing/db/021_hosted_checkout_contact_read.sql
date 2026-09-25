-- Events ticketing — 021: the API may read only the contact fields required
-- to prefill Stripe-hosted Checkout.
--
-- Migration 014 deliberately made delivery contacts write-only for the API.
-- Hosted Checkout (020) now joins the order to its stored email so Stripe can
-- prefill the same verified checkout address. PostgreSQL correctly refused
-- that join in production because no SELECT privilege had been granted.
--
-- Keep this column-scoped: the API still cannot read names or mobile numbers,
-- cannot update or delete contacts, and the analytics role remains excluded.

begin;

grant select (order_id, email)
  on ticketing.order_delivery_contacts to ticketing_api;

commit;
