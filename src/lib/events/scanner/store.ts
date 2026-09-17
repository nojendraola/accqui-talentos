// Durable scanner storage on the phone (IndexedDB).
//
// ── THE GUARANTEES THIS FILE EXISTS FOR ─────────────────────────────────────
// 1. NO SUCCESS BEFORE IT IS SAVED. `recordAdmission` resolves ADMIT only after
//    the IndexedDB transaction that wrote the record has COMPLETED. A caller
//    shows green on that resolution and never before.
// 2. ONE ADMISSION PER TICKET ON THIS DEVICE, ATOMICALLY. The decision reads the
//    device state, the journal entry for the ticket and the sequence counter,
//    and writes the record and the new counter, all inside ONE readwrite
//    transaction. The journal's `ticketId` index is UNIQUE, so even two tabs
//    racing cannot both write an admission for one ticket: the loser's
//    transaction aborts and it answers "already admitted".
// 3. A PACK IS READY ONLY AFTER A READ-BACK. Installing writes the verified
//    document, reads it back in a new transaction and verifies it again before
//    marking it installed. Anything missing or altered fails closed.
// 4. DISABLING IS LOCAL AND FINAL FOR THIS REGISTRATION. A disabled device
//    admits nobody; nothing in this file re-enables it.
// 5. UNSYNCED RECORDS ARE NEVER DISCARDED. Clearing the pack, surrendering or
//    installing a newer pack keeps every journal record until the server has
//    acknowledged it.
//
// 6. LOST STORAGE FAILS CLOSED. `checkIntegrity` compares the device record,
//    the sequence counter and the journal, and a separate marker in
//    localStorage that survives the loss of the database alone. Any gap is
//    "lost": scanning stops, the loss is recorded locally so a reload cannot
//    forget it, and the app never offers to pair a clean scanner in its place.
//
// Browser storage durability is CONDITIONAL (eviction, private windows, a
// cleared site). Scanning requires `navigator.storage.persisted()` to be true;
// clearing ALL site data cannot be detected on the phone itself, and the server
// then refuses to activate another device while the old one holds authority.

import { decideAdmission, type AdmissionRecord, type AdmissionRefusal } from "./admission";
import { verifyScannerPack, type VerifiedPack } from "./pack";
import { loadTrustedKeys, type TrustDomain, type VerificationResult } from "./verify-credential";

const DB_NAME = "accqui-scanner";
const DB_VERSION = 1;
const MARKER_KEY = "accqui-scanner-marker";
const OPEN_TIMEOUT_MS = 5_000;

export type StorageLossReason = "DEVICE_RECORD_MISSING" | "JOURNAL_INCOMPLETE" | "BEHIND_SERVER" | "STORE_UNAVAILABLE";

interface Marker { deviceId: string; eventId: string; pairedAt: string; lost?: StorageLossReason; lostAt?: string }

function readMarker(): Marker | null {
  try {
    const raw = localStorage.getItem(MARKER_KEY);
    return raw ? (JSON.parse(raw) as Marker) : null;
  } catch {
    return null;
  }
}

/** True when this browser has ever held a paired scanner that was not cleanly surrendered. */
export function hasScannerMarker(): boolean {
  return readMarker() !== null;
}

function writeMarker(marker: Marker) {
  try { localStorage.setItem(MARKER_KEY, JSON.stringify(marker)); } catch { /* reported by checkIntegrity */ }
}

export interface StoredDevice {
  key: "device";
  deviceId: string;
  deviceSecret: string;
  eventId: string;
  label: string;
  registeredAt: string;
  /** Set once, locally, before surrender. A disabled device admits nobody. */
  disabledAt: string | null;
  surrenderedAt: string | null;
}

export interface StoredPack {
  key: "pack";
  document: unknown;
  verificationKeys: unknown;
  event: { id: string; title: string; startsAt: string; endsAt: string; venueName: string };
  packVersion: number;
  authorityEpoch: number;
  installedAt: string;
  /** When the server was told this pack is installed (scanner-acknowledged). */
  acknowledgedAt: string | null;
}

export interface JournalRecord extends AdmissionRecord {
  method: "CAMERA" | "SCANNER_INPUT" | "MANUAL_REFERENCE";
  syncedAt: string | null;
  serverStatus: string | null;
  serverReason: string | null;
}

/** Browser storage calls can stall (blocked opens, pending deletions, permission
 *  checks). Everything the scanner waits on at startup is bounded. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms))]);
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException("Transaction aborted", "AbortError"));
    tx.onerror = () => { /* surfaced through onabort */ };
  });
}

export async function openScannerStore(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") throw new Error("This browser has no IndexedDB, so it cannot store admissions safely.");
  const open = indexedDB.open(DB_NAME, DB_VERSION);
  open.onupgradeneeded = () => {
    const db = open.result;
    db.createObjectStore("state", { keyPath: "key" });
    const journal = db.createObjectStore("journal", { keyPath: "recordId" });
    journal.createIndex("ticketId", "ticketId", { unique: true });
    journal.createIndex("sequence", "sequence", { unique: true });
  };
  // Opening can wait indefinitely (for example behind a pending deletion). A
  // scanner that cannot open its storage must say so, not spin.
  const db = await withTimeout(request(open), OPEN_TIMEOUT_MS, "Opening scanner storage");
  // Another tab or a storage clear deleting the database closes this
  // connection; later operations then fail and the app treats it as loss.
  db.onversionchange = () => db.close();
  return db;
}

export type Integrity =
  | { status: "unpaired" }
  | { status: "ok"; device: StoredDevice; sequence: number }
  | { status: "lost"; reason: StorageLossReason; deviceId: string | null; device: StoredDevice | null; localSequence: number | null };

/**
 * Is this phone's scanner storage whole? Also re-reads a loss recorded earlier,
 * so a reload can never forget it.
 */
export async function checkIntegrity(db: IDBDatabase, server?: { lastSyncedSequence: number }): Promise<Integrity> {
  const marker = readMarker();
  let device: StoredDevice | undefined;
  let counter: { value: number } | undefined;
  let loss: { reason: StorageLossReason } | undefined;
  let records: JournalRecord[];
  try {
    const tx = db.transaction(["state", "journal"], "readonly");
    [device, counter, loss, records] = await withTimeout(Promise.all([
      request(tx.objectStore("state").get("device")),
      request(tx.objectStore("state").get("sequence")),
      request(tx.objectStore("state").get("storageLoss")),
      request(tx.objectStore("journal").getAll()),
    ]), OPEN_TIMEOUT_MS, "Reading scanner storage");
  } catch {
    return { status: "lost", reason: "STORE_UNAVAILABLE", deviceId: marker?.deviceId ?? null, device: null, localSequence: null };
  }
  const lost = (reason: StorageLossReason): Integrity =>
    ({ status: "lost", reason, deviceId: device?.deviceId ?? marker?.deviceId ?? null, device: device ?? null,
      localSequence: counter?.value ?? null });

  if (marker?.lost) return lost(marker.lost);
  if (loss) return lost(loss.reason);
  if (!device) return marker ? lost("DEVICE_RECORD_MISSING") : { status: "unpaired" };
  if (marker && marker.deviceId !== device.deviceId) return lost("DEVICE_RECORD_MISSING");
  const sequence = counter?.value ?? 0;
  const sorted = records.map((r) => r.sequence).sort((a, b) => a - b);
  const contiguous = sorted.every((s, i) => s === i + 1);
  if (records.length !== sequence || !contiguous) return lost("JOURNAL_INCOMPLETE");
  if (server && server.lastSyncedSequence > sequence) return lost("BEHIND_SERVER");
  if (!marker) writeMarker({ deviceId: device.deviceId, eventId: device.eventId, pairedAt: device.registeredAt });
  return { status: "ok", device, sequence };
}

/** Record a detected loss durably, in the database (if it still works) and the marker. */
export async function recordStorageLoss(db: IDBDatabase | null, integrity: Extract<Integrity, { status: "lost" }>): Promise<void> {
  const marker = readMarker();
  writeMarker({ deviceId: integrity.deviceId ?? marker?.deviceId ?? "unknown", eventId: integrity.device?.eventId ?? marker?.eventId ?? "unknown",
    pairedAt: marker?.pairedAt ?? integrity.device?.registeredAt ?? new Date().toISOString(),
    lost: integrity.reason, lostAt: new Date().toISOString() });
  if (!db) return;
  try {
    const tx = db.transaction("state", "readwrite", { durability: "strict" });
    tx.objectStore("state").put({ key: "storageLoss", reason: integrity.reason, detectedAt: new Date().toISOString() });
    await withTimeout(done(tx), OPEN_TIMEOUT_MS, "Recording storage loss");
  } catch { /* the marker still holds it */ }
}

/** Whether the browser has granted persistent storage (not merely asked). */
export async function isPersisted(): Promise<boolean | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.persisted) return null;
  try { return await withTimeout(navigator.storage.persisted(), 3_000, "Checking persistent storage"); } catch { return false; }
}

/** Ask the browser not to evict this origin's storage. The answer is reported, not assumed. */
export async function requestPersistence(): Promise<"granted" | "not-granted" | "unsupported"> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return "unsupported";
  try {
    return (await withTimeout(navigator.storage.persist(), 3_000, "Requesting persistent storage")) ? "granted" : "not-granted";
  } catch {
    return "not-granted";
  }
}

export async function readDevice(db: IDBDatabase): Promise<StoredDevice | null> {
  const tx = db.transaction("state", "readonly");
  return (await request(tx.objectStore("state").get("device"))) ?? null;
}

export async function readPack(db: IDBDatabase): Promise<StoredPack | null> {
  const tx = db.transaction("state", "readonly");
  return (await request(tx.objectStore("state").get("pack"))) ?? null;
}

export async function saveDevice(db: IDBDatabase, device: Omit<StoredDevice, "key">): Promise<void> {
  if (readMarker()) {
    throw new Error("This phone already has scanner data (or a record that it was lost). It cannot be paired again here; escalate.");
  }
  const tx = db.transaction("state", "readwrite", { durability: "strict" });
  const existing = await request(tx.objectStore("state").get("device"));
  if (existing) {
    tx.abort();
    throw new Error("This phone is already paired. Hand it over before pairing again.");
  }
  tx.objectStore("state").put({ key: "device", ...device });
  await done(tx);
  writeMarker({ deviceId: device.deviceId, eventId: device.eventId, pairedAt: device.registeredAt });
}

/** `ACQS1.<eventId>.<deviceId>.<secret>`, shown once on the staff screen. */
export function parsePairingCode(text: string): { eventId: string; deviceId: string; deviceSecret: string } | null {
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  const match = new RegExp(`^ACQS1\\.(${uuid})\\.(${uuid})\\.([A-Za-z0-9_-]{43})$`).exec(text.trim());
  return match ? { eventId: match[1], deviceId: match[2], deviceSecret: match[3] } : null;
}

export async function listJournal(db: IDBDatabase): Promise<JournalRecord[]> {
  const tx = db.transaction("journal", "readonly");
  return request(tx.objectStore("journal").index("sequence").getAll());
}

/** Verify a pack from the server, store it, read it back, verify again. */
export async function installPack(
  db: IDBDatabase,
  payload: { pack: unknown; verificationKeys: unknown; event: StoredPack["event"] },
  trustDomain: TrustDomain,
): Promise<{ ok: true; pack: VerifiedPack } | { ok: false; reason: string }> {
  const device = await readDevice(db);
  if (!device) return { ok: false, reason: "not_registered" };
  if (device.disabledAt) return { ok: false, reason: "scanner_disabled" };
  const verify = async (document: unknown, keysDocument: unknown) => {
    const { keys } = await loadTrustedKeys(keysDocument, trustDomain);
    return verifyScannerPack(document, { trustDomain, keys, scannerId: device.deviceId });
  };
  const first = await verify(payload.pack, payload.verificationKeys);
  if (!first.ok) return { ok: false, reason: first.reason };
  const current = await readPack(db);
  if (current && (current.authorityEpoch > first.pack.authorityEpoch
      || (current.authorityEpoch === first.pack.authorityEpoch && current.packVersion > first.pack.packVersion))) {
    return { ok: false, reason: "older_than_installed" };
  }

  const tx = db.transaction("state", "readwrite", { durability: "strict" });
  tx.objectStore("state").put({
    key: "pack", document: payload.pack, verificationKeys: payload.verificationKeys, event: payload.event,
    packVersion: first.pack.packVersion, authorityEpoch: first.pack.authorityEpoch,
    installedAt: new Date().toISOString(), acknowledgedAt: null,
  } satisfies StoredPack);
  await done(tx);

  // Read back in a NEW transaction and verify what was actually stored.
  const stored = await readPack(db);
  if (!stored) return { ok: false, reason: "storage_readback_failed" };
  const second = await verify(stored.document, stored.verificationKeys);
  if (!second.ok || second.pack.packVersion !== first.pack.packVersion) return { ok: false, reason: "storage_readback_failed" };
  return { ok: true, pack: second.pack };
}

export async function markPackAcknowledged(db: IDBDatabase, packVersion: number): Promise<void> {
  const tx = db.transaction("state", "readwrite");
  const store = tx.objectStore("state");
  const pack: StoredPack | undefined = await request(store.get("pack"));
  if (pack && pack.packVersion === packVersion && !pack.acknowledgedAt) {
    store.put({ ...pack, acknowledgedAt: new Date().toISOString() });
  }
  await done(tx);
}

export type AdmissionOutcome =
  | { decision: "ADMIT"; record: JournalRecord }
  | { decision: "REFUSE"; reason: AdmissionRefusal | "storage_conflict" | "storage_lost"; credentialReason?: string; previous?: JournalRecord };

/**
 * Decide and record ONE scan, atomically. Resolves only after the transaction
 * has completed (ADMIT) or been abandoned (REFUSE).
 *
 * Only IndexedDB requests are awaited between opening the transaction and its
 * completion, so it stays active throughout.
 */
export async function recordAdmission(
  db: IDBDatabase,
  input: { pack: VerifiedPack; credential: VerificationResult; method: JournalRecord["method"]; now: Date },
): Promise<AdmissionOutcome> {
  const recordId = crypto.randomUUID();
  // "strict": the browser flushes to disk before reporting completion.
  const tx = db.transaction(["state", "journal"], "readwrite", { durability: "strict" });
  const state = tx.objectStore("state");
  const journal = tx.objectStore("journal");
  const completion = done(tx);

  const device: StoredDevice | undefined = await request(state.get("device"));
  const counter: { key: "sequence"; value: number } | undefined = await request(state.get("sequence"));
  const latest: { key: "lastAdmittedAt"; value: string } | undefined = await request(state.get("lastAdmittedAt"));
  const ticketId = input.credential.ok ? input.credential.ticketId : null;
  const previous: JournalRecord | undefined = ticketId ? await request(journal.index("ticketId").get(ticketId)) : undefined;
  const count = await request(journal.count());
  const lossRecorded = await request(state.get("storageLoss"));

  // Storage that is not whole never admits anyone.
  if (!device || lossRecorded || count !== (counter?.value ?? 0)) {
    tx.abort();
    await completion.catch(() => {});
    return { decision: "REFUSE", reason: "storage_lost" };
  }

  const decision = decideAdmission({
    device: {
      scannerId: device?.deviceId ?? "",
      status: device && !device.disabledAt ? "ACTIVE" : "DISABLED",
      authorityEpoch: input.pack.authorityEpoch,
    },
    pack: device && input.pack.scannerId === device.deviceId ? input.pack : null,
    credential: input.credential,
    journal: {
      findByTicket: (id) => (previous && previous.ticketId === id ? previous : undefined),
      lastSequence: counter?.value ?? 0,
      lastAdmittedAt: latest?.value ?? null,
    },
    now: input.now,
    newRecordId: recordId,
  });

  if (decision.decision === "REFUSE") {
    tx.abort();
    await completion.catch(() => {});
    return { decision: "REFUSE", reason: decision.reason, credentialReason: decision.credentialReason,
      previous: previous ?? undefined };
  }

  const record: JournalRecord = { ...decision.record, method: input.method, syncedAt: null, serverStatus: null, serverReason: null };
  journal.add(record);
  state.put({ key: "sequence", value: record.sequence });
  state.put({ key: "lastAdmittedAt", value: record.admittedAt });
  try {
    await completion;
  } catch {
    // A unique index refused the write: another tab admitted this ticket first.
    const again = await listJournal(db);
    const winner = again.find((r) => r.ticketId === record.ticketId);
    return { decision: "REFUSE", reason: winner ? "already_admitted_on_this_device" : "storage_conflict", previous: winner };
  }
  return { decision: "ADMIT", record };
}

export async function markSynced(
  db: IDBDatabase,
  results: { recordId: string | null; status: string; reason?: string }[],
): Promise<void> {
  const tx = db.transaction("journal", "readwrite");
  const journal = tx.objectStore("journal");
  const now = new Date().toISOString();
  for (const r of results) {
    if (!r.recordId) continue;
    const existing: JournalRecord | undefined = await request(journal.get(r.recordId));
    if (!existing) continue;
    const acknowledged = ["accepted", "duplicate", "conflict", "duplicate_conflict"].includes(r.status);
    journal.put({ ...existing, syncedAt: acknowledged ? now : existing.syncedAt,
      serverStatus: r.status, serverReason: r.reason ?? null });
  }
  await done(tx);
}

export async function lastSequence(db: IDBDatabase): Promise<number> {
  const tx = db.transaction("state", "readonly");
  const counter: { value: number } | undefined = await request(tx.objectStore("state").get("sequence"));
  return counter?.value ?? 0;
}

/** Handover step 3: disable scanning on this phone. Irreversible for this registration. */
export async function disableLocally(db: IDBDatabase): Promise<string> {
  const tx = db.transaction("state", "readwrite", { durability: "strict" });
  const store = tx.objectStore("state");
  const device: StoredDevice | undefined = await request(store.get("device"));
  if (!device) {
    tx.abort();
    throw new Error("This phone is not registered");
  }
  const disabledAt = device.disabledAt ?? new Date().toISOString();
  store.put({ ...device, disabledAt });
  await done(tx);
  return disabledAt;
}

/**
 * After the server confirmed the surrender: remove the credential and the pack.
 * Refuses while any journal record is unsynchronised.
 */
export async function forgetAfterSurrender(db: IDBDatabase): Promise<void> {
  const unsynced = (await listJournal(db)).filter((r) => !r.syncedAt);
  if (unsynced.length > 0) throw new Error(`${unsynced.length} admission(s) are not synchronised; nothing was removed.`);
  const tx = db.transaction(["state", "journal"], "readwrite", { durability: "strict" });
  tx.objectStore("state").clear();
  tx.objectStore("journal").clear();
  await done(tx);
  // Surrendered cleanly: this phone may be paired again later.
  try { localStorage.removeItem(MARKER_KEY); } catch { /* nothing to remove */ }
}
