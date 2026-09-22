// The hosted staging scanner must install the packs its OWN staging server signs,
// and nothing about that may reach a production build.
//
// ── WHAT THIS CAUGHT ────────────────────────────────────────────────────────
// Hosted staging runs a PRODUCTION build (NODE_ENV=production) and signs with a
// staging-only key in the DEVELOPMENT trust domain. The scanner pinned every
// production build to PRODUCTION, so on a real phone (21 September 2026) the
// staging scanner refused the staging server's pack: `untrusted_trust_domain`.
// Server readiness said "ready: true", because the refusal happens on the phone.
// Playwright never saw it either: it runs `next dev`, where the development
// opt-in applies.
//
// ── WHAT IS UNDER TEST ──────────────────────────────────────────────────────
// Nothing here is a fixture of the thing being checked. The pack and tickets
// come from the SERVICE's real hosted-staging signer (resolveTicketSigner with
// EVENTS_TICKET_ISSUANCE=true and a freshly generated key) and its real pack
// builder, shaped exactly as the download endpoint serves them. The scanner
// side is the same three calls `installPack` and the scan path make:
// loadTrustedKeys → verifyScannerPack, and verifyTicketCredential →
// decideAdmission. The trust domain comes from scannerTrustDomain() with
// nodeEnv "production", which is what a production-built scanner computes.

import { generateKeyPairSync, randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { decideAdmission, type AdmissionJournalView } from "@/lib/events/scanner/admission";
import { verifyScannerPack } from "@/lib/events/scanner/pack";
import {
  loadTrustedKeys, scannerTrustDomain, verifyTicketCredential, type TrustDomain,
} from "@/lib/events/scanner/verify-credential";

// The service is plain JavaScript without type declarations; import it by URL
// so the typecheck does not need them.
const service = (file: string) => import(/* @vite-ignore */ pathToFileURL(
  join(process.cwd(), "services/events-ticketing/src", file)).href);

type Signer = { trustDomain: TrustDomain; keyId: string; algorithm: string; publicJwk: unknown;
  sign(t: { ticketId: string; eventId: string }): string };

const pem = () => generateKeyPairSync("ec", { namedCurve: "P-256" })
  .privateKey.export({ type: "pkcs8", format: "pem" }).toString();

/** The hosted staging signer, resolved exactly as the deployed service resolves it. */
async function stagingSigner(): Promise<Signer> {
  const { resolveTicketSigner } = await service("ticket-credentials.js");
  return resolveTicketSigner({ NODE_ENV: "production", EVENTS_TICKET_ISSUANCE: "true", EVENTS_TICKET_SIGNING_KEY: pem() });
}

async function productionSigner(): Promise<Signer> {
  const { createTicketSigner } = await service("ticket-credentials.js");
  return createTicketSigner(pem(), { trustDomain: "PRODUCTION", kind: "test" });
}

/** A pack + key set shaped as GET /v1/scanner/pack serves them (scanning.js latestPackForDevice). */
async function servedPack(signer: Signer, opts: { validUntil?: Date } = {}) {
  const { buildPack } = await service("scanner-pack.js");
  const eventId = randomUUID();
  const scannerId = randomUUID();
  const tickets = [randomUUID(), randomUUID()];
  const now = Date.now();
  const pack = buildPack(signer, {
    eventId, scannerId, packVersion: 1, authorityEpoch: 1,
    preparedAt: new Date(now - 60_000).toISOString(),
    validFrom: new Date(now - 60_000).toISOString(),
    validUntil: (opts.validUntil ?? new Date(now + 3_600_000)).toISOString(),
    tickets: tickets.map((ticketId) => ({ ticketId, state: "ADMISSIBLE" })),
  });
  const verificationKeys = { trustDomain: signer.trustDomain,
    keys: [{ keyId: signer.keyId, trustDomain: signer.trustDomain, algorithm: signer.algorithm, publicJwk: signer.publicJwk }] };
  return { pack, verificationKeys, eventId, scannerId, tickets,
    credential: (ticketId: string, forEvent = eventId) => signer.sign({ ticketId, eventId: forEvent }) };
}

/** What installPack does before it writes anything. */
async function install(served: Awaited<ReturnType<typeof servedPack>>, trustDomain: TrustDomain) {
  const { keys } = await loadTrustedKeys(served.verificationKeys, trustDomain);
  return { keys, result: await verifyScannerPack(served.pack, { trustDomain, keys, scannerId: served.scannerId }) };
}

const emptyJournal: AdmissionJournalView = { findByTicket: () => undefined, lastSequence: 0, lastAdmittedAt: null };

const STAGING_BUILD = scannerTrustDomain({ nodeEnv: "production", stagingTrustDomain: "DEVELOPMENT" });
const PRODUCTION_BUILD = scannerTrustDomain({ nodeEnv: "production", stagingTrustDomain: undefined });

describe("scanner trust domain: the build setting", () => {
  it("a production build with the staging setting expects DEVELOPMENT", () => {
    expect(STAGING_BUILD).toBe("DEVELOPMENT");
  });

  it("a production build WITHOUT it stays PRODUCTION: the default is off", () => {
    expect(PRODUCTION_BUILD).toBe("PRODUCTION");
    expect(scannerTrustDomain({ nodeEnv: "production" })).toBe("PRODUCTION");
    // The development opt-in still cannot reach a production build.
    expect(scannerTrustDomain({ nodeEnv: "production", acceptDevelopmentKeys: true })).toBe("PRODUCTION");
  });

  it("is EXACT: a near-miss leaves production on PRODUCTION", () => {
    for (const value of ["", "development", "Development", " DEVELOPMENT", "DEVELOPMENT ", "DEV", "true", "PRODUCTION"]) {
      expect(scannerTrustDomain({ nodeEnv: "production", stagingTrustDomain: value }), JSON.stringify(value)).toBe("PRODUCTION");
    }
  });

  it("returns ONE domain, never both", () => {
    for (const d of [STAGING_BUILD, PRODUCTION_BUILD]) expect(["DEVELOPMENT", "PRODUCTION"]).toContain(d);
  });
});

describe("the production-built STAGING scanner installs a real staging-signed pack", () => {
  it("installs it and reads back the server's ticket list", async () => {
    const served = await servedPack(await stagingSigner());
    const { result } = await install(served, STAGING_BUILD);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pack.trustDomain).toBe("DEVELOPMENT");
    expect(result.pack.scannerId).toBe(served.scannerId);
    expect([...result.pack.tickets.keys()].sort()).toEqual([...served.tickets].sort());
  });

  it("admits a staging ticket once, then refuses the duplicate", async () => {
    const served = await servedPack(await stagingSigner());
    const { keys, result } = await install(served, STAGING_BUILD);
    if (!result.ok) throw new Error(result.reason);
    const device = { scannerId: served.scannerId, status: "ACTIVE" as const, authorityEpoch: 1 };
    const credential = await verifyTicketCredential(served.credential(served.tickets[0]),
      { trustDomain: STAGING_BUILD, keys, expectedEventId: served.eventId });
    expect(credential.ok).toBe(true);

    const first = decideAdmission({ device, pack: result.pack, credential, journal: emptyJournal, now: new Date(), newRecordId: randomUUID() });
    expect(first.decision).toBe("ADMIT");
    if (first.decision !== "ADMIT") return;
    const journal: AdmissionJournalView = {
      findByTicket: (id) => (id === first.record.ticketId ? first.record : undefined),
      lastSequence: first.record.sequence, lastAdmittedAt: first.record.admittedAt };
    const again = decideAdmission({ device, pack: result.pack, credential, journal, now: new Date(), newRecordId: randomUUID() });
    expect(again).toMatchObject({ decision: "REFUSE", reason: "already_admitted_on_this_device" });
  });

  it("still enforces EXPIRY, EVENT and TICKET LIST unchanged", async () => {
    const signer = await stagingSigner();
    const device = (s: { scannerId: string }) => ({ scannerId: s.scannerId, status: "ACTIVE" as const, authorityEpoch: 1 });

    // Expiry: a pack whose window has closed refuses admission.
    const expired = await servedPack(signer, { validUntil: new Date(Date.now() - 1_000) });
    const e = await install(expired, STAGING_BUILD);
    if (!e.result.ok) throw new Error(e.result.reason);
    const eCred = await verifyTicketCredential(expired.credential(expired.tickets[0]), { trustDomain: STAGING_BUILD, keys: e.keys });
    expect(decideAdmission({ device: device(expired), pack: e.result.pack, credential: eCred, journal: emptyJournal, now: new Date(), newRecordId: randomUUID() }))
      .toMatchObject({ decision: "REFUSE", reason: "pack_expired" });

    // Event and ticket list.
    const served = await servedPack(signer);
    const { keys, result } = await install(served, STAGING_BUILD);
    if (!result.ok) throw new Error(result.reason);
    const otherEvent = await verifyTicketCredential(served.credential(served.tickets[0], randomUUID()), { trustDomain: STAGING_BUILD, keys });
    expect(decideAdmission({ device: device(served), pack: result.pack, credential: otherEvent, journal: emptyJournal, now: new Date(), newRecordId: randomUUID() }))
      .toMatchObject({ decision: "REFUSE", reason: "wrong_event" });
    const stranger = await verifyTicketCredential(served.credential(randomUUID()), { trustDomain: STAGING_BUILD, keys });
    expect(decideAdmission({ device: device(served), pack: result.pack, credential: stranger, journal: emptyJournal, now: new Date(), newRecordId: randomUUID() }))
      .toMatchObject({ decision: "REFUSE", reason: "not_on_ticket_list" });
  });

  it("is bound to its scanner: another device cannot install it", async () => {
    const served = await servedPack(await stagingSigner());
    const { keys } = await loadTrustedKeys(served.verificationKeys, STAGING_BUILD);
    expect(await verifyScannerPack(served.pack, { trustDomain: STAGING_BUILD, keys, scannerId: randomUUID() }))
      .toEqual({ ok: false, reason: "wrong_scanner" });
  });
});

describe("wrong trust domain is rejected, in BOTH directions", () => {
  it("a PRODUCTION build rejects the staging pack, its keys and its tickets", async () => {
    const served = await servedPack(await stagingSigner());
    const { keys, result } = await install(served, PRODUCTION_BUILD);
    expect(keys.size).toBe(0);
    expect(result).toEqual({ ok: false, reason: "untrusted_trust_domain" });
    expect(await verifyTicketCredential(served.credential(served.tickets[0]), { trustDomain: PRODUCTION_BUILD, keys }))
      .toEqual({ ok: false, reason: "untrusted_trust_domain" });
  });

  it("the STAGING build rejects a production-signed pack and ticket", async () => {
    const served = await servedPack(await productionSigner());
    const { keys, result } = await install(served, STAGING_BUILD);
    expect(keys.size).toBe(0);
    expect(result).toEqual({ ok: false, reason: "untrusted_trust_domain" });
    expect(await verifyTicketCredential(served.credential(served.tickets[0]), { trustDomain: STAGING_BUILD, keys }))
      .toEqual({ ok: false, reason: "untrusted_trust_domain" });
  });
});

describe("invalid signatures are rejected by the staging build", () => {
  const flip = (sig: string) => (sig[0] === "A" ? "B" : "A") + sig.slice(1);

  it("a tampered pack signature", async () => {
    const served = await servedPack(await stagingSigner());
    const tampered = { ...served, pack: { ...served.pack, signature: flip(served.pack.signature) } };
    expect((await install(tampered, STAGING_BUILD)).result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("a tampered pack body under the original signature", async () => {
    const served = await servedPack(await stagingSigner());
    const later = new Date(Date.parse(served.pack.validUntil) + 86_400_000).toISOString();
    const tampered = { ...served, pack: { ...served.pack, validUntil: later } };
    expect((await install(tampered, STAGING_BUILD)).result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("a pack signed by a DIFFERENT staging key than the one served", async () => {
    const served = await servedPack(await stagingSigner());
    const other = await servedPack(await stagingSigner());
    const swapped = { ...served, verificationKeys: other.verificationKeys };
    expect((await install(swapped, STAGING_BUILD)).result).toEqual({ ok: false, reason: "unknown_key" });
  });

  it("a tampered ticket credential", async () => {
    const served = await servedPack(await stagingSigner());
    const { keys } = await install(served, STAGING_BUILD);
    const text = served.credential(served.tickets[0]);
    const cut = text.lastIndexOf(".") + 1;
    expect(await verifyTicketCredential(text.slice(0, cut) + flip(text.slice(cut)), { trustDomain: STAGING_BUILD, keys }))
      .toEqual({ ok: false, reason: "bad_signature" });
  });
});

// The production site (22 September 2026): the service's DEPLOYED production
// signer — resolveTicketSigner with EVENTS_TICKET_TRUST_DOMAIN=PRODUCTION, the
// only way a deployment can reach it — against a production-built scanner.
// Before migration 016 and that setting, no production signer existed at all,
// so every ticket sold on the production site would have been refused here.
describe("the production-built scanner installs a pack from the deployed PRODUCTION signer", () => {
  async function deployedProductionSigner(): Promise<Signer> {
    const { resolveTicketSigner } = await service("ticket-credentials.js");
    return resolveTicketSigner({ NODE_ENV: "production", EVENTS_TICKET_ISSUANCE: "true",
      EVENTS_TICKET_SIGNING_KEY: pem(), EVENTS_TICKET_TRUST_DOMAIN: "PRODUCTION" });
  }

  it("installs it, admits a ticket once and refuses the duplicate", async () => {
    const signer = await deployedProductionSigner();
    expect(signer.trustDomain).toBe("PRODUCTION");
    const served = await servedPack(signer);
    const { keys, result } = await install(served, PRODUCTION_BUILD);
    if (!result.ok) throw new Error(result.reason);
    const device = { scannerId: served.scannerId, status: "ACTIVE" as const, authorityEpoch: 1 };
    const credential = await verifyTicketCredential(served.credential(served.tickets[0]),
      { trustDomain: PRODUCTION_BUILD, keys, expectedEventId: served.eventId });
    expect(credential.ok).toBe(true);
    const first = decideAdmission({ device, pack: result.pack, credential, journal: emptyJournal, now: new Date(), newRecordId: randomUUID() });
    expect(first.decision).toBe("ADMIT");
    if (first.decision !== "ADMIT") return;
    const journal: AdmissionJournalView = {
      findByTicket: (id) => (id === first.record.ticketId ? first.record : undefined),
      lastSequence: first.record.sequence, lastAdmittedAt: first.record.admittedAt };
    expect(decideAdmission({ device, pack: result.pack, credential, journal, now: new Date(), newRecordId: randomUUID() }))
      .toMatchObject({ decision: "REFUSE", reason: "already_admitted_on_this_device" });
  });

  it("is refused by the STAGING scanner, and a staging pack by the production scanner", async () => {
    const production = await servedPack(await deployedProductionSigner());
    expect((await install(production, STAGING_BUILD)).result.ok).toBe(false);
    const staging = await servedPack(await stagingSigner());
    expect((await install(staging, PRODUCTION_BUILD)).result.ok).toBe(false);
  });
});
