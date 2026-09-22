// The offline admission DECISION for one scan. Pure: no storage, no clock, no
// network. The caller supplies the device's state, its installed verified pack,
// a read of its local admission journal, the credential verification result and
// the current time.
//
// ── WHAT AN "ADMIT" MEANS HERE ──────────────────────────────────────────────
// A PROPOSED admission record. The scanner may show success only AFTER that
// record is durably written to local storage in the same transaction that
// checks the ticket is not already in the journal. Durable storage, multi-tab
// coordination and sync are not built; nothing here may be shown to staff as
// "admitted" on its own.
//
// ── CONFIRMED RULES THIS ENFORCES (docs/architecture/events-scanner-operating-policies.md) ──
// • A device that has been disabled or has surrendered admits nobody.
// • The pack must be for this device and its current authority epoch.
// • Ticket states are only what the SERVER recorded when the pack was made.
//   A newer server-recorded change is invisible until a newer pack is installed
//   and acknowledged; this function never pretends otherwise.
//
// ── WHAT IT DOES NOT DECIDE ─────────────────────────────────────────────────
// No sales cutoff, checkout window or pack lifetime is chosen here (not
// approved). The pack's own validFrom/validUntil are enforced as stated.
// Handover, surrender, sync and conflict resolution are separate steps.

import type { VerifiedPack } from "./pack";
import type { VerificationResult } from "./verify-credential";

export interface ScannerDevice {
  scannerId: string;
  /** DISABLED covers a local disable and a completed surrender. */
  status: "ACTIVE" | "DISABLED";
  authorityEpoch: number;
}

export interface AdmissionRecord {
  recordId: string;
  scannerId: string;
  authorityEpoch: number;
  packVersion: number;
  eventId: string;
  ticketId: string;
  /** Per-device, strictly increasing; sync uploads in this order. */
  sequence: number;
  admittedAt: string;
}

/** A read of the device's local admission journal. */
export interface AdmissionJournalView {
  findByTicket(ticketId: string): AdmissionRecord | undefined;
  lastSequence: number;
  /** The latest admittedAt in the journal, or null when it is empty. */
  lastAdmittedAt: string | null;
}

export type AdmissionRefusal =
  | "scanner_disabled"
  | "no_pack"
  | "pack_not_for_this_scanner"
  | "clock_behind_records"
  | "pack_not_yet_valid"
  | "pack_expired"
  | "invalid_credential"
  | "wrong_event"
  | "not_on_ticket_list"
  | "already_admitted_before_pack"
  | "already_admitted_on_this_device";

export type AdmissionDecision =
  | { decision: "ADMIT"; record: AdmissionRecord }
  | { decision: "REFUSE"; reason: AdmissionRefusal; credentialReason?: string; previous?: AdmissionRecord };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function decideAdmission(input: {
  device: ScannerDevice;
  pack: VerifiedPack | null;
  credential: VerificationResult;
  journal: AdmissionJournalView;
  now: Date;
  newRecordId: string;
}): AdmissionDecision {
  const { device, pack, credential, journal, now } = input;
  const refuse = (reason: AdmissionRefusal, extra: Partial<AdmissionDecision> = {}): AdmissionDecision =>
    ({ decision: "REFUSE", reason, ...extra } as AdmissionDecision);

  if (device.status !== "ACTIVE") return refuse("scanner_disabled");
  if (!pack) return refuse("no_pack");
  if (pack.scannerId !== device.scannerId || pack.authorityEpoch !== device.authorityEpoch) {
    return refuse("pack_not_for_this_scanner");
  }
  const at = now.getTime();
  // A clock earlier than something this device already recorded (or than the
  // pack's preparation) has been wound back. Fail closed rather than let the
  // pack's window be replayed.
  if (Number.isNaN(at) || at < Date.parse(pack.preparedAt)
      || (journal.lastAdmittedAt !== null && at < Date.parse(journal.lastAdmittedAt))) {
    return refuse("clock_behind_records");
  }
  if (at < Date.parse(pack.validFrom)) return refuse("pack_not_yet_valid");
  if (at >= Date.parse(pack.validUntil)) return refuse("pack_expired");

  if (!credential.ok) return refuse("invalid_credential", { credentialReason: credential.reason });
  if (credential.trustDomain !== pack.trustDomain) return refuse("invalid_credential", { credentialReason: "untrusted_trust_domain" });
  if (credential.eventId !== pack.eventId) return refuse("wrong_event");

  const state = pack.tickets.get(credential.ticketId);
  if (state === undefined) return refuse("not_on_ticket_list");
  if (state === "ADMITTED") return refuse("already_admitted_before_pack");
  const previous = journal.findByTicket(credential.ticketId);
  if (previous) return refuse("already_admitted_on_this_device", { previous });

  if (!UUID.test(input.newRecordId)) throw new Error("newRecordId must be a lowercase UUID");
  return {
    decision: "ADMIT",
    record: {
      recordId: input.newRecordId,
      scannerId: device.scannerId,
      authorityEpoch: device.authorityEpoch,
      packVersion: pack.packVersion,
      eventId: pack.eventId,
      ticketId: credential.ticketId,
      sequence: journal.lastSequence + 1,
      admittedAt: now.toISOString(),
    },
  };
}
