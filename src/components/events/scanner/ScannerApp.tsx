"use client";

// The door scanner. Works offline once a pack is installed.
//
// ── WHAT STAFF CAN RELY ON ──────────────────────────────────────────────────
// • GREEN MEANS SAVED. "ADMIT" appears only after the admission record has been
//   written to this phone's storage (store.ts, one strict IndexedDB transaction).
// • NO ADMIT AND NO "OFFLINE READY" WITHOUT A VERIFIED PACK AND DURABLE STORAGE:
//   the storage must pass its integrity check and the browser must have granted
//   persistent storage.
// • A SECOND SCAN IS REFUSED, including after a reload, because the refusal
//   comes from the stored journal, not from memory.
// • LOST STORAGE STOPS THE PHONE. If the stored device, journal or counter is
//   missing or behind the server, the phone stops scanning, records and reports
//   the loss, and never offers to pair a clean scanner in its place.
// • THIS PHONE ONLY KNOWS ITS PACK. A change recorded on the server reaches it
//   only with a newer pack.
// • HANDOVER IS CONTROLLED. Sync, conflicts resolved, disable here, surrender.
// • "OFFLINE READY" MEANS IT CAN REOPEN OFFLINE: a complete copy of this page and
//   its assets is saved (offline-shell.ts), not merely a service worker in control.
// • NO CONFIDENT COUNT AFTER STORAGE LOSS: saved and unsent scans read "unknown".
// • NO GREEN RESULT WHILE THE PHONE CANNOT SCAN. After handover, storage loss or
//   pack expiry, an earlier ADMIT is not left on screen.
//
// NOT PROVEN HERE: behaviour on every phone model; see the device matrix in
// docs/architecture/events-scanner-offline-app.md.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { VerifiedPack } from "@/lib/events/scanner/pack";
import { verifyScannerPack } from "@/lib/events/scanner/pack";
import {
  loadTrustedKeys, scannerTrustDomain, verifyTicketCredential, type TrustDomain, type VerificationResult,
} from "@/lib/events/scanner/verify-credential";
import {
  checkIntegrity, disableLocally, forgetAfterSurrender, installPack, isPersisted, lastSequence, listJournal,
  markPackAcknowledged, markSynced, openScannerStore, parsePairingCode, readPack, recordAdmission, recordStorageLoss,
  hasScannerMarker, requestPersistence, saveDevice,
  type AdmissionOutcome, type Integrity, type JournalRecord, type StoredDevice, type StoredPack,
} from "@/lib/events/scanner/store";
import { offlineShellComplete, requestOfflineShell } from "@/lib/events/scanner/offline-shell";
import { provenDecoder } from "@/lib/events/scanner/qr-decoder";
import { syncBatches } from "@/lib/events/scanner/sync-batches";
import { CameraScanner } from "./CameraScanner";

const TRUST_DOMAIN: TrustDomain = scannerTrustDomain({
  nodeEnv: process.env.NODE_ENV,
  acceptDevelopmentKeys: process.env.NEXT_PUBLIC_EVENTS_SCANNER_ACCEPT_DEV_KEYS === "true",
  // Inlined at BUILD time. Set only by the hosted staging build configuration.
  stagingTrustDomain: process.env.NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN,
});

const REFUSAL_TEXT: Record<string, string> = {
  scanner_disabled: "This phone is disabled for scanning.",
  no_pack: "No ticket pack is installed.",
  pack_not_for_this_scanner: "The installed pack belongs to another device.",
  clock_behind_records: "This phone's clock is earlier than its own records. Check the date and time.",
  pack_not_yet_valid: "The pack is not valid yet.",
  pack_expired: "The pack has expired. Prepare a new one online.",
  invalid_credential: "Not a valid Accqui ticket for this scanner.",
  wrong_event: "Ticket for a different event.",
  not_on_ticket_list: "Not on this phone's ticket list.",
  already_admitted_before_pack: "Already admitted (recorded before this pack).",
  already_admitted_on_this_device: "Already admitted on this phone.",
  storage_conflict: "Could not save the scan. Try again.",
  storage_lost: "Scanner storage is not intact. Stop scanning and tell the event manager.",
};

const LOSS_TEXT: Record<string, string> = {
  DEVICE_RECORD_MISSING: "This phone's scanner registration is missing from its storage.",
  JOURNAL_INCOMPLETE: "Some saved admissions are missing from this phone's storage.",
  BEHIND_SERVER: "The server has admissions from this phone that are no longer stored on it.",
  STORE_UNAVAILABLE: "This phone's scanner storage cannot be read.",
};

/** Same derivation as the service's ticketReference(). */
function referenceFor(ticketId: string) {
  return ticketId.replace(/-/g, "").slice(0, 10).toUpperCase().replace(/(.{5})/, "$1-");
}

type ServerDevice = {
  device: { status: string; authorityEpoch: number | null; latestPackVersion: number | null; acknowledgedPackVersion: number | null;
    lastSyncedSequence: number; openConflicts: number; storageLossReportedAt: string | null };
  otherDeviceActive: boolean;
  event: { title: string };
};

type Result = { outcome: AdmissionOutcome; label: string };

export function ScannerApp() {
  const [db, setDb] = useState<IDBDatabase | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [integrity, setIntegrity] = useState<Integrity | null>(null);
  const [stored, setStored] = useState<StoredPack | null>(null);
  const [pack, setPack] = useState<VerifiedPack | null>(null);
  const [keys, setKeys] = useState<Awaited<ReturnType<typeof loadTrustedKeys>>["keys"] | null>(null);
  const [journal, setJournal] = useState<JournalRecord[]>([]);
  // Two separate facts: what the browser says about the network, and whether
  // the last request to the server got an answer. Offline if either says so.
  const [browserOnline, setBrowserOnline] = useState(true);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const online = browserOnline && reachable !== false;
  const [phase, setPhase] = useState("starting");
  const phaseRef = useRef("starting");
  const [stalledPhase, setStalledPhase] = useState<string | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [swControlled, setSwControlled] = useState(false);
  // A complete saved copy of this page and its assets (see offline-shell.ts).
  const [shellSaved, setShellSaved] = useState<boolean | null>(null);
  // An online attempt to save that copy finished and the copy is still incomplete.
  const [shellFailed, setShellFailed] = useState(false);
  // The camera's QR decoder has decoded a real QR on this phone (qr-decoder.ts).
  const [decoderOk, setDecoderOk] = useState<boolean | null>(null);
  const [server, setServer] = useState<ServerDevice | null>(null);
  const [lossReported, setLossReported] = useState(false);
  const [message, setMessage] = useState<{ tone: "good" | "bad" | "info"; text: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // The pack's validity window is re-evaluated against a ticking clock.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const device: StoredDevice | null = integrity && integrity.status !== "unpaired" ? integrity.device : null;
  const authHeader = useMemo(() => (device ? `Scanner ${device.deviceId}.${device.deviceSecret}` : null), [device]);

  /** Re-read everything from storage and decide what this phone may do. */
  const refresh = useCallback(async (database: IDBDatabase, serverSequence?: number) => {
    const checked = await checkIntegrity(database, serverSequence === undefined ? undefined : { lastSyncedSequence: serverSequence });
    if (checked.status === "lost") await recordStorageLoss(database, checked);
    setIntegrity(checked);
    setPersisted(await isPersisted());
    if (checked.status !== "ok") {
      setStored(null); setPack(null); setKeys(null);
      setJournal(checked.status === "lost" ? await listJournal(database).catch(() => []) : []);
      return checked;
    }
    const [p, j] = await Promise.all([readPack(database), listJournal(database)]);
    setStored(p);
    setJournal(j);
    if (p) {
      const trusted = await loadTrustedKeys(p.verificationKeys, TRUST_DOMAIN);
      const verified = await verifyScannerPack(p.document, { trustDomain: TRUST_DOMAIN, keys: trusted.keys, scannerId: checked.device.deviceId });
      setKeys(trusted.keys);
      setPack(verified.ok ? verified.pack : null);
      if (!verified.ok) setMessage({ tone: "bad", text: `The stored pack failed verification (${verified.reason}). Scanning is blocked.` });
    } else {
      setPack(null); setKeys(null);
    }
    return checked;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!globalThis.crypto?.subtle) {
          throw new Error("This browser cannot verify tickets (no Web Crypto). Open the scanner over HTTPS.");
        }
        setPhase("requesting persistent storage"); phaseRef.current = "requesting persistent storage";
        await requestPersistence();
        let database: IDBDatabase | null = null;
        try {
          setPhase("opening storage"); phaseRef.current = "opening storage";
          database = await openScannerStore();
        } catch {
          // A phone that never held a scanner simply cannot scan here; one that did has lost its storage.
          if (!hasScannerMarker()) throw new Error("This browser's storage is unavailable (for example a private window), so it cannot scan.");
          const lost: Integrity = { status: "lost", reason: "STORE_UNAVAILABLE", deviceId: null, device: null, localSequence: null };
          await recordStorageLoss(null, lost);
          if (!cancelled) { setIntegrity(lost); setPersisted(await isPersisted()); }
          return;
        }
        if (cancelled) return;
        setDb(database);
        setPhase("checking storage integrity"); phaseRef.current = "checking storage integrity";
        await refresh(database);
        setPhase("ready"); phaseRef.current = "ready";
      } catch (error) {
        setFatal(error instanceof Error ? error.message : String(error));
      }
    })();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/scanner-sw.js", { scope: "/scanner" }).catch(() => {});
      navigator.serviceWorker.ready.then(() => setSwControlled(!!navigator.serviceWorker.controller)).catch(() => {});
      navigator.serviceWorker.addEventListener("controllerchange", () => setSwControlled(!!navigator.serviceWorker.controller));
    }
    const update = () => { setBrowserOnline(navigator.onLine); if (navigator.onLine) setReachable(null); };
    update();
    // Watchdog: whatever stalls, the phone must end in a clear state, never a spinner.
    const watchdog = window.setTimeout(() => {
      if (cancelled) return;
      setStalledPhase(phaseRef.current);
      setIntegrity((current) => {
        if (current) return current;
        if (!hasScannerMarker()) {
          setFatal("Scanner storage did not respond, so this browser cannot scan.");
          return current;
        }
        const lost: Integrity = { status: "lost", reason: "STORE_UNAVAILABLE", deviceId: null, device: null, localSequence: null };
        void recordStorageLoss(null, lost);
        return lost;
      });
    }, 15_000);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      cancelled = true; window.clearTimeout(watchdog);
      window.removeEventListener("online", update); window.removeEventListener("offline", update);
    };
  }, [refresh]);

  // Make sure this page can be reopened offline: check the saved copy, and while
  // online ask the service worker to save one if it is missing or incomplete.
  const ensureOfflineShell = useCallback(async () => {
    let attempted = false;
    try {
      if (!(await offlineShellComplete()) && navigator.onLine) {
        attempted = true;
        await requestOfflineShell();
      }
      const complete = await offlineShellComplete();
      setShellSaved(complete);
      setShellFailed(attempted && !complete);
    } catch {
      setShellSaved(false);
      setShellFailed(attempted);
    }
  }, []);
  // The decoder is proven once per page load, offline as well as online: it is
  // part of the page, so a page that loaded has it, and the proof shows it works.
  useEffect(() => {
    let cancelled = false;
    void provenDecoder().then((decoder) => { if (!cancelled) setDecoderOk(decoder !== null); });
    return () => { cancelled = true; };
  }, []);
  const retryOfflinePreparation = useCallback(async () => {
    setDecoderOk(null);
    setShellFailed(false);
    const decoder = await provenDecoder({ retry: true });
    setDecoderOk(decoder !== null);
    await ensureOfflineShell();
  }, [ensureOfflineShell]);
  useEffect(() => {
    if (!swControlled) return;
    const timer = window.setTimeout(() => { void ensureOfflineShell(); }, 0);
    const onOnline = () => { void ensureOfflineShell(); };
    window.addEventListener("online", onOnline);
    return () => { window.clearTimeout(timer); window.removeEventListener("online", onOnline); };
  }, [ensureOfflineShell, swControlled]);

  const call = useCallback(async (path: string, init?: { method?: string; body?: unknown; auth?: string }) => {
    const auth = init?.auth ?? authHeader;
    const response = await fetch(`/api/events-scanner/${path}`, {
      method: init?.method ?? "GET",
      headers: { ...(auth ? { authorization: auth } : {}), ...(init?.body ? { "content-type": "application/json" } : {}) },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.message ?? `Request failed (${response.status})`), { status: response.status, code: body.code });
    return body;
  }, [authHeader]);

  const sync = useCallback(async (): Promise<boolean> => {
    if (!db || !device) return false;
    const unsynced = (await listJournal(db)).filter((r) => !r.syncedAt);
    if (unsynced.length === 0) return true;
    try {
      // In sequence order, one bounded batch at a time, each marked synced
      // before the next is sent (sync-batches.ts explains the limit).
      const results: { status: string }[] = [];
      for (const batch of syncBatches(unsynced)) {
        const body = await call("admissions", { method: "POST", body: { records: batch.map((r) => ({
          recordId: r.recordId, scannerId: r.scannerId, authorityEpoch: r.authorityEpoch, eventId: r.eventId, ticketId: r.ticketId,
          packVersion: r.packVersion, sequence: r.sequence, admittedAt: r.admittedAt })) } });
        await markSynced(db, body.results);
        results.push(...body.results);
        setJournal(await listJournal(db));
      }
      setReachable(true);
      const rejected = results.filter((r) => r.status === "rejected").length;
      const conflicts = results.filter((r) => r.status === "conflict").length;
      setMessage(rejected || conflicts
        ? { tone: "bad", text: `Synchronised with problems: ${conflicts} conflict(s), ${rejected} rejected. Tell the event manager.` }
        : { tone: "good", text: `Synchronised ${unsynced.length} admission(s).` });
      return rejected === 0;
    } catch (error) {
      // Batches already accepted stay marked; show what is left.
      setJournal(await listJournal(db));
      const status = (error as { status?: number }).status;
      if (status === undefined) {
        setReachable(false);
        setMessage({ tone: "info", text: "Could not reach the server. Scans stay saved on this phone." });
      } else {
        // The server answered and refused. "Could not reach" would send staff
        // looking for signal that is already there.
        setMessage({ tone: "bad", text: `The server refused the upload (${status}). Scans stay saved on this phone. Tell the event manager.` });
      }
      return false;
    }
  }, [call, db, device]);

  /** Ask the server about this device; compare what it holds with this phone. */
  const checkServer = useCallback(async () => {
    if (!db || !device) return;
    try {
      const status: ServerDevice = await call("device");
      setServer(status);
      setReachable(true);
      if (status.device.storageLossReportedAt) {
        const lost: Integrity = { status: "lost", reason: "BEHIND_SERVER", deviceId: device.deviceId, device, localSequence: null };
        await recordStorageLoss(db, lost);
        setLossReported(true);
        await refresh(db);
        return;
      }
      await refresh(db, status.device.lastSyncedSequence);
    } catch (error) {
      if ((error as { status?: number }).status === undefined) setReachable(false);
    }
  }, [call, db, device, refresh]);

  // Check with the server once per paired device (and when coming back online),
  // not on every re-render: a check re-reads storage, which re-renders.
  const checkServerRef = useRef(checkServer);
  useEffect(() => { checkServerRef.current = checkServer; }, [checkServer]);
  const deviceId = device?.deviceId ?? null;
  useEffect(() => {
    if (!deviceId) return;
    const timer = window.setTimeout(() => { void checkServerRef.current(); }, 0);
    return () => window.clearTimeout(timer);
  }, [deviceId]);

  // A detected loss is reported as soon as the phone can reach the server, and
  // whatever admissions survive are uploaded as evidence. Nothing is recovered.
  useEffect(() => {
    if (!db || integrity?.status !== "lost" || !integrity.device || lossReported) return;
    const lost = integrity;
    const report = async () => {
      try {
        await sync();
        await call("storage-loss", { method: "POST", body: { reason: lost.reason, localSequence: lost.localSequence },
          auth: `Scanner ${lost.device!.deviceId}.${lost.device!.deviceSecret}` });
        setLossReported(true);
      } catch { /* retried below while online */ }
    };
    void report();
    const timer = window.setInterval(() => { if (navigator.onLine) void report(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [call, db, integrity, lossReported, sync]);

  useEffect(() => {
    if (!device || device.disabledAt || integrity?.status !== "ok") return;
    const timer = setInterval(() => { if (navigator.onLine) void sync(); }, 20_000);
    const onOnline = () => { void sync(); void checkServerRef.current(); };
    window.addEventListener("online", onOnline);
    return () => { clearInterval(timer); window.removeEventListener("online", onOnline); };
  }, [device, integrity, sync]);

  async function pair(text: string) {
    if (!db) return;
    const parsed = parsePairingCode(text);
    if (!parsed) {
      setMessage({ tone: "bad", text: "That is not an Accqui scanner pairing code." });
      return;
    }
    setBusy(true);
    try {
      // Confirm the credential with the server before storing anything.
      const status: ServerDevice = await call("device", { auth: `Scanner ${parsed.deviceId}.${parsed.deviceSecret}` });
      await saveDevice(db, { deviceId: parsed.deviceId, deviceSecret: parsed.deviceSecret, eventId: parsed.eventId,
        label: "Paired phone", registeredAt: new Date().toISOString(), disabledAt: null, surrenderedAt: null });
      setServer(status);
      await refresh(db);
      setMessage({ tone: "info", text: status.device.status === "ACTIVE"
        ? "Paired. Download the pack while online."
        : "Paired. An event manager must activate this phone before a pack can be installed." });
    } catch (error) {
      setMessage({ tone: "bad", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function downloadPack() {
    if (!db) return;
    setBusy(true);
    try {
      await sync();
      const payload = await call("pack");
      const installed = await installPack(db, payload, TRUST_DOMAIN);
      if (!installed.ok) {
        setMessage({ tone: "bad", text: `The pack was not installed (${installed.reason}).` });
        return;
      }
      await refresh(db);
      try {
        await call("pack-acknowledgements", { method: "POST", body: { packVersion: installed.pack.packVersion } });
        await markPackAcknowledged(db, installed.pack.packVersion);
        await refresh(db);
        setMessage({ tone: "good", text: `Pack v${installed.pack.packVersion} installed, verified and acknowledged.` });
        void ensureOfflineShell();
      } catch {
        setMessage({ tone: "info", text: `Pack v${installed.pack.packVersion} installed and verified; the server has not received the acknowledgement yet.` });
      }
      await checkServer();
    } catch (error) {
      setMessage({ tone: "bad", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const admit = useCallback(async (credential: VerificationResult, method: JournalRecord["method"], label: string) => {
    if (!db || !pack || busyRef.current) return;
    busyRef.current = true;
    try {
      let outcome: AdmissionOutcome;
      try {
        outcome = await recordAdmission(db, { pack, credential, method, now: new Date() });
      } catch {
        outcome = { decision: "REFUSE", reason: "storage_lost" };
      }
      // Shown only now: the transaction has completed (or was abandoned).
      setResult({ outcome, label });
      if (outcome.decision === "REFUSE" && outcome.reason === "storage_lost") {
        await refresh(db).catch(() => {
          setIntegrity({ status: "lost", reason: "STORE_UNAVAILABLE", deviceId: device?.deviceId ?? null, device, localSequence: null });
        });
        return;
      }
      setJournal(await listJournal(db));
      if (outcome.decision === "ADMIT" && navigator.onLine) void sync();
    } finally {
      busyRef.current = false;
    }
  }, [db, device, pack, refresh, sync]);

  const onScannedText = useCallback(async (text: string, method: "CAMERA" | "SCANNER_INPUT") => {
    if (!pack || !keys) return;
    const credential = await verifyTicketCredential(text.trim(), { trustDomain: TRUST_DOMAIN, keys, expectedEventId: pack.eventId });
    await admit(credential, method, credential.ok ? referenceFor(credential.ticketId) : "Unreadable code");
  }, [admit, keys, pack]);

  async function onManualReference(reference: string) {
    if (!pack) return;
    const wanted = reference.trim().toUpperCase();
    const matches = [...pack.tickets.keys()].filter((id) => referenceFor(id) === wanted);
    if (matches.length !== 1) {
      setResult({ outcome: { decision: "REFUSE", reason: "not_on_ticket_list" }, label: wanted || "No reference" });
      return;
    }
    await admit({ ok: true, trustDomain: pack.trustDomain, keyId: pack.keyId, ticketId: matches[0], eventId: pack.eventId },
      "MANUAL_REFERENCE", wanted);
  }

  async function handover() {
    if (!db || !device) return;
    setBusy(true);
    try {
      if (!(await sync())) throw new Error("Step 1 failed: not every admission reached the server. Stay online and try again.");
      if ((await listJournal(db)).some((r) => !r.syncedAt)) throw new Error("Step 1 failed: some admissions are still unsynchronised.");
      const status: ServerDevice = await call("device");
      if (status.device.openConflicts > 0) {
        throw new Error(`Step 2: ${status.device.openConflicts} conflict(s) must be resolved by the event manager first.`);
      }
      if (!window.confirm("Disable scanning on this phone? It cannot be re-enabled.")) return;
      const disabledAt = await disableLocally(db);
      await refresh(db);
      await call("surrender", { method: "POST", body: { lastSequence: await lastSequence(db), disabledLocallyAt: disabledAt } });
      await forgetAfterSurrender(db);
      setServer(null);
      setResult(null);
      await refresh(db);
      setMessage({ tone: "good", text: "Handover complete. This phone has surrendered its scanning authority; the manager can activate the replacement." });
    } catch (error) {
      setMessage({ tone: "bad", text: (error as Error).message });
      await refresh(db);
    } finally {
      setBusy(false);
    }
  }

  if (fatal) return <main className="sc-main sc-scanner"><p className="sc-alert sc-alert--bad">{fatal}</p></main>;
  if (!integrity) return <main className="sc-main sc-scanner"><p data-testid="scanner-starting" data-phase={phase}>Checking scanner storage… ({phase})</p></main>;

  const unsynced = journal.filter((r) => !r.syncedAt).length;
  const packValid = !!pack && now >= Date.parse(pack.validFrom) && now < Date.parse(pack.validUntil);
  const serverLost = !!server?.device.storageLossReportedAt;
  const notReady: string[] = [];
  if (integrity.status !== "ok") notReady.push("scanner storage is not intact");
  if (persisted !== true) notReady.push("this browser has not granted persistent storage");
  if (!pack) notReady.push("no verified pack");
  else if (!packValid) notReady.push("the pack is not valid now");
  if (device?.disabledAt) notReady.push("scanning is disabled on this phone");
  if (serverLost) notReady.push("storage loss was reported");
  const canScan = notReady.length === 0;
  if (canScan && !stored?.acknowledgedAt) notReady.push("the pack is not yet acknowledged to the server");
  if (canScan && !swControlled) notReady.push("the app is not yet cached for offline reload");
  else if (canScan && shellSaved !== true) {
    notReady.push(!online ? "the app is not saved for reopening offline; connect to finish"
      : shellFailed ? "the app could not be saved for reopening offline; check the connection, then tap Retry"
      : "saving the app for reopening offline");
  }
  // Camera scanning offline needs a decoder that has actually decoded a QR here.
  // Typed codes and ticket references do not, so this gates the badge, not canScan.
  if (canScan && decoderOk === null) notReady.push("checking the camera QR decoder");
  else if (canScan && decoderOk === false) notReady.push("the camera QR decoder failed its check on this phone; tap Retry");
  const offlineReady = notReady.length === 0;
  const canRetryPreparation = !offlineReady && online && (shellFailed || decoderOk === false);

  return (
    <main className="sc-main sc-scanner">
      <header className="sc-status" data-testid="scanner-status">
        <span><span className={`sc-dot ${online ? "sc-dot--on" : "sc-dot--off"}`} aria-hidden />
          <b data-testid="connectivity">{online ? "Online" : "Offline — scans are saved on this phone"}</b></span>
        {integrity.status !== "unpaired" ? (
          <span data-testid="offline-ready" data-ready={offlineReady ? "true" : "false"}>
            {offlineReady
              ? <span className="sc-badge sc-badge--ready">Offline ready</span>
              : <><span className="sc-badge sc-badge--notready">Not offline ready</span> <span className="sc-muted">{notReady.join("; ")}</span></>}
            {canRetryPreparation ? (
              <button type="button" className="sc-button sc-button--secondary" data-testid="offline-retry"
                onClick={() => void retryOfflinePreparation()} disabled={busy}>
                Retry offline preparation
              </button>
            ) : null}
          </span>
        ) : null}
        {integrity.status === "lost" ? (
          // Lost storage: the journal on this phone is no longer the whole story, so it must not
          // produce a confident count. "Not yet sent: 0" here read as "nothing pending" on a phone
          // that had just lost an unsent admission (real iPhone, 17 September 2026).
          <span data-testid="scan-counts" data-known="false">
            Saved scans: <b>unknown</b> · Not yet sent: <b data-testid="unsynced-count">unknown</b>
            {" "}· some may have been lost
            {journal.length > 0
              ? <span className="sc-muted" data-testid="readable-records"> ({journal.length} still readable on this phone, {unsynced} of them not yet sent)</span>
              : null}
          </span>
        ) : (
          <span data-testid="scan-counts" data-known="true">
            Saved scans: {journal.length} · Not yet sent: <b data-testid="unsynced-count">{unsynced}</b>
          </span>
        )}
      </header>

      {message ? <p className={`sc-alert sc-alert--${message.tone}`} role="status">{message.text}</p> : null}

      {integrity.status === "lost" ? (
        <section className="sc-card sc-alert sc-alert--bad" role="alert" data-testid="storage-lost" data-stalled-phase={stalledPhase ?? undefined}>
          <h2>Stop scanning with this phone</h2>
          <p><b>{LOSS_TEXT[integrity.reason]}</b> Admissions it saved may be gone, including any it never sent, so it could let someone in twice.</p>
          <p>Tell the event manager now. Digital admission for this event must pause and be escalated.</p>
          <p>Do not pair this phone again and do not start another phone on your own: the server will not let a replacement take over.</p>
          <p className="sc-muted">
            Device {integrity.deviceId ? integrity.deviceId.slice(0, 8) : "unknown"} · reason {integrity.reason} · report{" "}
            <span data-testid="loss-report">{lossReported ? "sent to the server" : integrity.device ? "not sent yet (needs a connection)" : "cannot be sent from this phone (its credentials are gone); tell the manager in person"}</span>
          </p>
        </section>
      ) : null}

      {integrity.status === "unpaired" ? <Pair onPair={(t) => void pair(t)} busy={busy} /> : null}

      {integrity.status === "ok" && device ? (
        <section className="sc-card">
          <h2>{stored?.event.title ?? server?.event.title ?? "Paired phone"}</h2>
          <p className="sc-muted">
            {device.deviceId.slice(0, 8)} · server status: <b data-testid="server-device-status">{server?.device.status ?? (online ? "…" : "unknown while offline")}</b>
            {device.disabledAt ? <> · <b>disabled on this phone</b></> : null}
          </p>
          {server?.device.status === "REGISTERED" && server.otherDeviceActive ? (
            <p className="sc-alert sc-alert--bad" data-testid="other-device-active">
              Another phone holds scanning authority for this event. This phone cannot be activated until that one hands over. If this
              phone used to be that scanner and its browser data was cleared, its admissions may be lost: stop and tell the event manager.
            </p>
          ) : null}
          {persisted !== true ? (
            <p className="sc-alert sc-alert--info" data-testid="persistence-needed">
              This browser has not granted persistent storage, so saved scans could be cleared and scanning is blocked. On iPhone, add the
              scanner to the Home Screen and open it from there. On Android Chrome, install the app (menu → Install app / Add to Home screen).
            </p>
          ) : null}
          {stored && pack ? (
            <p data-testid="pack-status">
              Pack v{pack.packVersion} · {pack.tickets.size} tickets · valid until {new Date(pack.validUntil).toLocaleString("en-GB")} ·{" "}
              {stored.acknowledgedAt ? "acknowledged to the server" : "not yet acknowledged to the server"}
            </p>
          ) : <p>No pack installed.</p>}
          {server?.device.latestPackVersion && pack && server.device.latestPackVersion > pack.packVersion ? (
            <p className="sc-alert sc-alert--info">A newer pack (v{server.device.latestPackVersion}) is recorded on the server. This phone uses v{pack.packVersion} until you download it.</p>
          ) : null}
          <div className="sc-row">
            <button type="button" className="sc-button sc-button--secondary" onClick={() => void downloadPack()} disabled={busy || !!device.disabledAt}>
              Download pack
            </button>
            <button type="button" className="sc-button sc-button--secondary" onClick={() => void sync()} disabled={busy}>Synchronise now</button>
          </div>
        </section>
      ) : null}

      {canScan ? (
        <section className="sc-card" aria-labelledby="h-scan">
          <h2 id="h-scan">Scan</h2>
          <ResultCard result={result} />
          <CameraScanner onText={(t) => void onScannedText(t, "CAMERA")} />
          <ScannerInput onSubmit={(t) => void onScannedText(t, "SCANNER_INPUT")} />
          <ManualReference onSubmit={(r) => void onManualReference(r)} />
        </section>
      ) : result?.outcome.decision === "REFUSE" ? <section className="sc-card"><ResultCard result={result} /></section> : null}

      {integrity.status === "ok" && device ? (
        <section className="sc-card" aria-labelledby="h-handover">
          <h2 id="h-handover">Hand over this phone</h2>
          <ol className="sc-muted">
            <li>Every admission is sent to the server.</li>
            <li>Any conflicts are resolved by the event manager.</li>
            <li>Scanning is disabled on this phone.</li>
            <li>This phone surrenders its authority. Only then can the replacement be activated.</li>
          </ol>
          <p className="sc-muted">If this phone cannot reach the server, do not start a replacement: pause digital admission and escalate.</p>
          <button type="button" className="sc-button sc-button--danger" onClick={() => void handover()} disabled={busy || !online}>
            Start handover
          </button>
        </section>
      ) : null}
    </main>
  );
}

function ResultCard({ result }: { result: Result | null }) {
  if (!result) return <p className="sc-result sc-result--idle" data-testid="scan-result">Ready to scan.</p>;
  const { outcome } = result;
  if (outcome.decision === "ADMIT") {
    return (
      <div className="sc-result sc-result--admit" role="alert" data-testid="scan-result" data-decision="ADMIT">
        <b>ADMIT</b><span>Ticket {result.label} · saved on this phone as #{outcome.record.sequence}</span>
      </div>
    );
  }
  return (
    <div className="sc-result sc-result--refuse" role="alert" data-testid="scan-result" data-decision="REFUSE" data-reason={outcome.reason}>
      <b>DO NOT ADMIT</b>
      <span>{REFUSAL_TEXT[outcome.reason] ?? outcome.reason}{outcome.credentialReason ? ` (${outcome.credentialReason})` : ""}</span>
      <span>{result.label}{outcome.previous ? ` · first admitted ${new Date(outcome.previous.admittedAt).toLocaleTimeString("en-GB")}` : ""}</span>
    </div>
  );
}

function Pair({ onPair, busy }: { onPair: (text: string) => void; busy: boolean }) {
  const [value, setValue] = useState("");
  return (
    <section className="sc-card" data-testid="pair">
      <h2>Pair this phone</h2>
      <p className="sc-muted">
        The event manager selects &ldquo;Pair a new phone&rdquo; on the staff screen. Scan the pairing code it shows, or paste the text.
        On iPhone, add this scanner to the Home Screen and open it from there first: a Home Screen app keeps its own storage.
      </p>
      <CameraScanner onText={(t) => { if (t.startsWith("ACQS1.")) onPair(t); }} label="Scan pairing code" />
      <form className="sc-form" onSubmit={(e) => { e.preventDefault(); onPair(value); }}>
        <label className="sc-field">Pairing code
          <input value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} data-testid="pairing-input" />
        </label>
        <button type="submit" className="sc-button sc-button--primary" disabled={busy || !value.trim()}>Pair</button>
      </form>
    </section>
  );
}

function ScannerInput({ onSubmit }: { onSubmit: (text: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form className="sc-form" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSubmit(value); setValue(""); }}>
      <label className="sc-field">Scanner input (hardware scanner or pasted code)
        <input value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} data-testid="scanner-input" />
      </label>
      <button type="submit" className="sc-button sc-button--primary">Check code</button>
    </form>
  );
}

function ManualReference({ onSubmit }: { onSubmit: (reference: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form className="sc-form" onSubmit={(e) => { e.preventDefault(); onSubmit(value); setValue(""); }}>
      <label className="sc-field">Ticket reference (when a code will not scan)
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="ABCDE-12345" autoComplete="off" data-testid="manual-reference" />
      </label>
      <button type="submit" className="sc-button sc-button--secondary">Check reference</button>
    </form>
  );
}
