// The offline admission DECISION (pure). Storage, sync and handover are not
// here; an ADMIT is a proposed record, not a shown success.

import { describe, expect, it } from "vitest";
import { decideAdmission, type AdmissionJournalView, type AdmissionRecord, type ScannerDevice } from "@/lib/events/scanner/admission";
import type { VerifiedPack } from "@/lib/events/scanner/pack";
import type { VerificationResult } from "@/lib/events/scanner/verify-credential";

const EVENT = "8a5cd5c0-d580-4f8c-8ab1-5fdda8d73f3a";
const SCANNER = "3b0f8a51-6c2d-4e7f-9a1b-2c3d4e5f6a7b";
const OPEN = "6f1c2b9e-3d4a-4b5c-8d6e-7f8091a2b3c4";
const SYNCED = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const ABSENT = "22222222-2222-4222-8222-222222222222";
const RECORD_ID = "9f9f9f9f-1111-4222-8333-444455556666";

const device: ScannerDevice = { scannerId: SCANNER, status: "ACTIVE", authorityEpoch: 2 };
const pack: VerifiedPack = {
  trustDomain: "DEVELOPMENT", keyId: "dev-0123456789abcdef", eventId: EVENT, scannerId: SCANNER,
  packVersion: 3, authorityEpoch: 2, preparedAt: "2027-06-01T15:00:00.000Z",
  validFrom: "2027-06-01T16:00:00.000Z", validUntil: "2027-06-01T23:00:00.000Z",
  tickets: new Map([[OPEN, "ADMISSIBLE"], [SYNCED, "ADMITTED"]]),
};
const credential = (ticketId = OPEN, eventId = EVENT): VerificationResult =>
  ({ ok: true, trustDomain: "DEVELOPMENT", keyId: pack.keyId, ticketId, eventId });
const journal = (records: AdmissionRecord[] = []): AdmissionJournalView => ({
  findByTicket: (id) => records.find((r) => r.ticketId === id),
  lastSequence: records.length ? Math.max(...records.map((r) => r.sequence)) : 0,
  lastAdmittedAt: records.length ? records.map((r) => r.admittedAt).sort().at(-1)! : null,
});
const during = new Date("2027-06-01T19:00:00.000Z");
const decide = (over: Partial<Parameters<typeof decideAdmission>[0]> = {}) => decideAdmission({
  device, pack, credential: credential(), journal: journal(), now: during, newRecordId: RECORD_ID, ...over });

describe("offline admission decision", () => {
  it("proposes a record for an admissible ticket on this device's pack", () => {
    const earlier: AdmissionRecord = { recordId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", scannerId: SCANNER, authorityEpoch: 2,
      packVersion: 3, eventId: EVENT, ticketId: "33333333-3333-4333-8333-333333333333", sequence: 7, admittedAt: "2027-06-01T18:00:00.000Z" };
    expect(decide({ journal: journal([earlier]) })).toEqual({
      decision: "ADMIT",
      record: { recordId: RECORD_ID, scannerId: SCANNER, authorityEpoch: 2, packVersion: 3, eventId: EVENT,
        ticketId: OPEN, sequence: 8, admittedAt: during.toISOString() },
    });
  });

  it("admits nobody on a disabled or surrendered device, whatever else is valid", () => {
    expect(decide({ device: { ...device, status: "DISABLED" } })).toEqual({ decision: "REFUSE", reason: "scanner_disabled" });
  });

  it("refuses without a pack, or with a pack for another device or authority epoch", () => {
    expect(decide({ pack: null })).toMatchObject({ reason: "no_pack" });
    expect(decide({ pack: { ...pack, scannerId: "00000000-0000-4000-8000-000000000001" } })).toMatchObject({ reason: "pack_not_for_this_scanner" });
    expect(decide({ device: { ...device, authorityEpoch: 3 } })).toMatchObject({ reason: "pack_not_for_this_scanner" });
  });

  it("enforces only the window the pack states, with the end exclusive", () => {
    expect(decide({ now: new Date("2027-06-01T15:30:00.000Z") })).toMatchObject({ reason: "pack_not_yet_valid" });
    expect(decide({ now: new Date(pack.validUntil) })).toMatchObject({ reason: "pack_expired" });
    expect(decide({ now: new Date(Date.parse(pack.validUntil) - 1) })).toMatchObject({ decision: "ADMIT" });
  });

  it("fails closed when the clock is behind the pack or this device's own records", () => {
    expect(decide({ now: new Date("2027-06-01T14:00:00.000Z") })).toMatchObject({ reason: "clock_behind_records" });
    const later: AdmissionRecord = { recordId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", scannerId: SCANNER, authorityEpoch: 2,
      packVersion: 3, eventId: EVENT, ticketId: "44444444-4444-4444-8444-444444444444", sequence: 1, admittedAt: "2027-06-01T20:00:00.000Z" };
    expect(decide({ journal: journal([later]) })).toMatchObject({ reason: "clock_behind_records" });
    expect(decide({ now: new Date(Number.NaN) })).toMatchObject({ reason: "clock_behind_records" });
  });

  it("passes through why a credential failed, and refuses another event or trust domain", () => {
    expect(decide({ credential: { ok: false, reason: "bad_signature" } }))
      .toEqual({ decision: "REFUSE", reason: "invalid_credential", credentialReason: "bad_signature" });
    expect(decide({ credential: { ...credential(), trustDomain: "PRODUCTION" } as VerificationResult }))
      .toMatchObject({ reason: "invalid_credential", credentialReason: "untrusted_trust_domain" });
    expect(decide({ credential: credential(OPEN, "00000000-0000-4000-8000-000000000002") })).toMatchObject({ reason: "wrong_event" });
  });

  it("refuses a genuine ticket that is not on this pack", () => {
    // A server-recorded change made after this pack was prepared is NOT visible
    // here; only a newer, acknowledged pack changes the answer.
    expect(decide({ credential: credential(ABSENT) })).toMatchObject({ reason: "not_on_ticket_list" });
  });

  it("refuses a ticket already admitted, whether synced before the pack or on this device", () => {
    expect(decide({ credential: credential(SYNCED) })).toMatchObject({ reason: "already_admitted_before_pack" });
    const first = decide();
    if (first.decision !== "ADMIT") throw new Error("expected ADMIT");
    expect(decide({ journal: journal([first.record]), now: new Date(Date.parse(first.record.admittedAt) + 1000),
      newRecordId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }))
      .toEqual({ decision: "REFUSE", reason: "already_admitted_on_this_device", previous: first.record });
  });

  it("requires a well-formed record id only when it would record an admission", () => {
    expect(() => decide({ newRecordId: "not-a-uuid" })).toThrow(/newRecordId/);
    expect(decide({ newRecordId: "not-a-uuid", credential: credential(ABSENT) })).toMatchObject({ reason: "not_on_ticket_list" });
  });
});
