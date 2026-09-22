// Hosted ticket signing, and refusing money we cannot fulfil.
//
// A hosted deployment runs NODE_ENV=production — a production BUILD, not the
// production SITE. The development signer is correctly closed to it, so without
// a hosted path it could never issue a ticket; and a checkout that takes a
// payment it cannot fulfil is worse than one that refuses.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import {
  TRUST_DOMAINS, TicketCredentialError, parseCredential, resolveTicketSigner,
} from "../src/ticket-credentials.js";
import { PaymentsRepository, PaymentError } from "../src/payments.js";

const pem = () => generateKeyPairSync("ec", { namedCurve: "P-256" })
  .privateKey.export({ type: "pkcs8", format: "pem" });

describe("hosted ticket signing", () => {
  it("issues in a production runtime from a key supplied by the environment", () => {
    const signer = resolveTicketSigner({
      NODE_ENV: "production",
      EVENTS_TICKET_ISSUANCE: "true",
      EVENTS_TICKET_SIGNING_KEY: pem(),
    });
    assert.ok(signer, "a hosted deployment must be able to issue");
    assert.equal(signer.kind, "staging");
    // Named so a log line or an issuerKind cannot be mistaken for a laptop key.
    assert.notEqual(signer.kind, "development");
  });

  it("keeps the EXISTING QR format and trust domain, so a staging ticket stays refusable", () => {
    const signer = resolveTicketSigner({
      NODE_ENV: "production",
      EVENTS_TICKET_ISSUANCE: "true",
      EVENTS_TICKET_SIGNING_KEY: pem(),
    });
    const ticketId = "11111111-1111-4111-8111-111111111111";
    const eventId = "22222222-2222-4222-8222-222222222222";
    const credential = signer.sign({ ticketId, eventId });
    const parsed = parseCredential(credential);

    // Same grammar as every other credential this system produces.
    assert.ok(credential.startsWith("ACQT1."));
    assert.equal(parsed.trustDomain, "DEVELOPMENT");
    assert.equal(parsed.ticketId, ticketId);
    assert.equal(parsed.eventId, eventId);
    // PRODUCTION is the domain a future production verifier will demand. A
    // staging ticket must fall on the refused side of that line, and the only
    // thing separating staging from a developer's laptop is the KEY.
    assert.notEqual(parsed.trustDomain, "PRODUCTION");
    assert.match(parsed.keyId, /^dev-[0-9a-f]{16}$/);
    assert.equal(TRUST_DOMAINS.PRODUCTION, "PRD");
  });

  it("two different keys produce different key ids, so staging is distinguishable", () => {
    const one = resolveTicketSigner({
      NODE_ENV: "production", EVENTS_TICKET_ISSUANCE: "true", EVENTS_TICKET_SIGNING_KEY: pem() });
    const two = resolveTicketSigner({
      NODE_ENV: "production", EVENTS_TICKET_ISSUANCE: "true", EVENTS_TICKET_SIGNING_KEY: pem() });
    assert.notEqual(one.keyId, two.keyId);
  });

  it("refuses a key without the flag, and a flag without a key", () => {
    // A key that appears in the environment is not consent to start issuing.
    assert.throws(
      () => resolveTicketSigner({ NODE_ENV: "production", EVENTS_TICKET_SIGNING_KEY: pem() }),
      (e) => e instanceof TicketCredentialError && e.code === "signing_key_not_enabled");
    assert.throws(
      () => resolveTicketSigner({ NODE_ENV: "production", EVENTS_TICKET_ISSUANCE: "true" }),
      (e) => e instanceof TicketCredentialError && e.code === "signing_key_missing");
  });

  it("is EXACT, and leaves the development path alone", () => {
    for (const value of ["TRUE", "1", "yes", " true"]) {
      // Not enabled, and a key present with a non-exact flag is still refused.
      assert.throws(() => resolveTicketSigner({
        NODE_ENV: "production", EVENTS_TICKET_ISSUANCE: value, EVENTS_TICKET_SIGNING_KEY: pem() }));
    }
    // Production with nothing hosted configured still issues nothing.
    assert.equal(resolveTicketSigner({ NODE_ENV: "production" }), null);
    // And the development branch is untouched: no dev flag, no signer.
    assert.equal(resolveTicketSigner({ NODE_ENV: "test" }), null);
  });
});

describe("checkout refuses what it cannot fulfil", () => {
  const ORDER = {
    id: "o1", status: "RESERVED", payable_pence: 3000, currency: "GBP",
    points_hold_ref: null, member_ref: "m1", release_requested_at: null,
  };
  // A pool that answers the ownership SELECT with the row, so the guard is
  // reached through the SAME path production takes — inside the transaction,
  // after ownership. `rows: []` stands in for somebody else's order.
  const poolReturning = (rows) => ({
    connect: async () => ({
      query: async (sql) => (/from ticketing\.orders/i.test(sql)
        ? { rows, rowCount: rows.length }
        : { rows: [], rowCount: 0 }),
      release() {},
    }),
  });
  const payments = (tickets, rows = [ORDER]) => new PaymentsRepository(poolReturning(rows), {
    provider: { kind: "stripe" }, webhookSecret: "whsec_x",
    orders: null, rewards: null, tickets, env: { NODE_ENV: "test" },
  });

  it("refuses to take a payment when no ticket issuer is configured", async () => {
    // Before the charge, not at issuance after it — afterwards there is real
    // money to unwind.
    await assert.rejects(
      payments({ issuerKind: "none" }).createIntent({ orderId: "o1", memberRef: "m1" }),
      (e) => e instanceof PaymentError
        && e.code === "fulfilment_unavailable" && e.httpStatus === 503);
  });

  it("still answers a NON-OWNER with order_not_found, not with service availability", async () => {
    // The guard must sit after ownership. Whether this deployment can issue
    // tickets is not something to disclose to somebody who may not see the
    // order at all — and putting the check at the top of the method turned
    // that 404 into a 503, which is how this test earned its place.
    await assert.rejects(
      payments({ issuerKind: "none" }, []).createIntent({ orderId: "o1", memberRef: "someone-else" }),
      (e) => e instanceof PaymentError && e.code === "order_not_found" && e.httpStatus === 404);
  });

  it("does not refuse when an issuer IS configured", async () => {
    // Gets past the guard and fails later on machinery this test does not
    // provide, which is what proves the guard let it through.
    await assert.rejects(
      payments({ issuerKind: "staging" }).createIntent({ orderId: "o1", memberRef: "m1" }),
      (e) => !(e instanceof PaymentError) || e.code !== "fulfilment_unavailable");
  });
});
