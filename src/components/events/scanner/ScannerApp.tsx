"use client";

// The door scanner. Works offline once a pack is installed.
//
// ── WHAT STAFF CAN RELY ON ──────────────────────────────────────────────────
// • GREEN MEANS SAVED. "Admit" appears only after the admission record has been
//   written to this phone's storage (store.ts, one IndexedDB transaction).
// • A SECOND SCAN IS REFUSED, including after a reload, because the refusal
//   comes from the stored journal, not from memory.
// • OFFLINE IS NORMAL. Scans are saved on the phone and sent when the phone is
//   online again; each is received by the server exactly once.
// • THIS PHONE ONLY KNOWS ITS PACK. A change recorded on the server after the
//   pack was installed reaches this phone only with a newer pack.
// • HANDOVER IS CONTROLLED. Sync, conflicts resolved, disable here, surrender.
//   A lost phone cannot be replaced remotely.
//
// NOT PROVEN HERE: behaviour on specific physical phones, storage eviction under
// pressure, and camera decoding on each phone model.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { VerifiedPack } from "@/lib/events/scanner/pack";
import { verifyScannerPack } from "@/lib/events/scanner/pack";
import {
  loadTrustedKeys, scannerTrustDomain, verifyTicketCredential, type TrustDomain, type VerificationResult,
} from "@/lib/events/scanner/verify-credential";
import {
  disableLocally, forgetAfterSurrender, installPack, lastSequence, listJournal, markPackAcknowledged, markSynced,
  openScannerStore, readDevice, readPack, recordAdmission, requestPersistence, saveDevice,
  type AdmissionOutcome, type JournalRecord, type StoredDevice, type StoredPack,
} from "@/lib/events/scanner/store";
import { CameraScanner } from "./CameraScanner";

const TRUST_DOMAIN: TrustDomain = scannerTrustDomain({
  nodeEnv: process.env.NODE_ENV,
  acceptDevelopmentKeys: process.env.NEXT_PUBLIC_EVENTS_SCANNER_ACCEPT_DEV_KEYS === "true",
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
};

/** Same derivation as the service's ticketReference(). */
function referenceFor(ticketId: string) {
  return ticketId.replace(/-/g, "").slice(0, 10).toUpperCase().replace(/(.{5})/, "$1-");
}

type ServerDevice = { device: { status: string; authorityEpoch: number | null; latestPackVersion: number | null;
  acknowledgedPackVersion: number | null; lastSyncedSequence: number; openConflicts: number }; event: { title: string } };

type Result = { outcome: AdmissionOutcome; at: string; label: string };

export function ScannerApp() {
  const [db, setDb] = useState<IDBDatabase | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [device, setDevice] = useState<StoredDevice | null>(null);
  const [stored, setStored] = useState<StoredPack | null>(null);
  const [pack, setPack] = useState<VerifiedPack | null>(null);
  const [keys, setKeys] = useState<Awaited<ReturnType<typeof loadTrustedKeys>>["keys"] | null>(null);
  const [journal, setJournal] = useState<JournalRecord[]>([]);
  const [online, setOnline] = useState(true);
  const [persistence, setPersistence] = useState<string>("unknown");
  const [server, setServer] = useState<ServerDevice | null>(null);
  const [message, setMessage] = useState<{ tone: "good" | "bad" | "info"; text: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const authHeader = useMemo(() => (device ? `Scanner ${device.deviceId}.${device.deviceSecret}` : null), [device]);

  const refresh = useCallback(async (database: IDBDatabase) => {
    const [d, p, j] = await Promise.all([readDevice(database), readPack(database), listJournal(database)]);
    setDevice(d);
    setStored(p);
    setJournal(j);
    if (p && d) {
      const trusted = await loadTrustedKeys(p.verificationKeys, TRUST_DOMAIN);
      const verified = await verifyScannerPack(p.document, { trustDomain: TRUST_DOMAIN, keys: trusted.keys, scannerId: d.deviceId });
      setKeys(trusted.keys);
      setPack(verified.ok ? verified.pack : null);
      if (!verified.ok) setMessage({ tone: "bad", text: `The stored pack failed verification (${verified.reason}). Scanning is blocked.` });
    } else {
      setPack(null);
      setKeys(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!globalThis.crypto?.subtle) throw new Error("This browser cannot verify tickets (no Web Crypto). Use a supported browser over HTTPS or localhost.");
        const database = await openScannerStore();
        if (cancelled) return;
        setDb(database);
        await refresh(database);
        setPersistence(await requestPersistence());
      } catch (error) {
        setFatal(error instanceof Error ? error.message : String(error));
      }
    })();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/scanner-sw.js", { scope: "/scanner" }).catch(() => {});
    }
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { cancelled = true; window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, [refresh]);

  const call = useCallback(async (path: string, init?: { method?: string; body?: unknown }) => {
    const response = await fetch(`/api/events-scanner/${path}`, {
      method: init?.method ?? "GET",
      headers: { ...(authHeader ? { authorization: authHeader } : {}), ...(init?.body ? { "content-type": "application/json" } : {}) },
      body: init?.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.message ?? `Request failed (${response.status})`), { status: response.status, code: body.code });
    return body;
  }, [authHeader]);

  const loadServerDevice = useCallback(async () => {
    if (!device) return;
    try {
      setServer(await call("device"));
      setOnline(true);
    } catch (error) {
      if ((error as { status?: number }).status === undefined) setOnline(false);
    }
  }, [call, device]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadServerDevice(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadServerDevice]);

  const sync = useCallback(async (): Promise<boolean> => {
    if (!db || !device) return false;
    const unsynced = (await listJournal(db)).filter((r) => !r.syncedAt);
    if (unsynced.length === 0) return true;
    try {
      const body = await call("admissions", { method: "POST", body: { records: unsynced.map((r) => ({
        recordId: r.recordId, scannerId: r.scannerId, authorityEpoch: r.authorityEpoch, eventId: r.eventId, ticketId: r.ticketId,
        packVersion: r.packVersion, sequence: r.sequence, admittedAt: r.admittedAt })) } });
      await markSynced(db, body.results);
      setJournal(await listJournal(db));
      setOnline(true);
      const rejected = body.results.filter((r: { status: string }) => r.status === "rejected").length;
      const conflicts = body.results.filter((r: { status: string }) => r.status === "conflict").length;
      setMessage(rejected || conflicts
        ? { tone: "bad", text: `Synchronised with problems: ${conflicts} conflict(s), ${rejected} rejected. Tell the event manager.` }
        : { tone: "good", text: `Synchronised ${unsynced.length} admission(s).` });
      await loadServerDevice();
      return rejected === 0;
    } catch (error) {
      if ((error as { status?: number }).status === undefined) setOnline(false);
      setMessage({ tone: "info", text: "Could not reach the server. Scans stay saved on this phone." });
      return false;
    }
  }, [call, db, device, loadServerDevice]);

  useEffect(() => {
    if (!device || device.disabledAt) return;
    const timer = setInterval(() => { if (navigator.onLine) void sync(); }, 20_000);
    const onOnline = () => { void sync(); };
    window.addEventListener("online", onOnline);
    return () => { clearInterval(timer); window.removeEventListener("online", onOnline); };
  }, [device, sync]);

  async function register(eventId: string, label: string) {
    if (!db) return;
    setBusy(true);
    try {
      const created = await call("register", { method: "POST", body: { eventId, label } });
      await saveDevice(db, { deviceId: created.deviceId, deviceSecret: created.deviceSecret, eventId, label,
        registeredAt: new Date().toISOString(), disabledAt: null, surrenderedAt: null });
      await refresh(db);
      setMessage({ tone: "info", text: "Registered. An event manager must activate this phone before a pack can be installed." });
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
        setMessage({ tone: "good", text: `Pack v${installed.pack.packVersion} installed, verified and acknowledged. Scanning works offline.` });
      } catch {
        setMessage({ tone: "info", text: `Pack v${installed.pack.packVersion} installed and verified; the server has not received the acknowledgement yet.` });
      }
      await loadServerDevice();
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
      const outcome = await recordAdmission(db, { pack, credential, method, now: new Date() });
      // Shown only now: the transaction has completed (or was abandoned).
      setResult({ outcome, at: new Date().toISOString(), label });
      setJournal(await listJournal(db));
      if (outcome.decision === "ADMIT" && navigator.onLine) void sync();
    } finally {
      busyRef.current = false;
    }
  }, [db, pack, sync]);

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
      setResult({ outcome: { decision: "REFUSE", reason: "not_on_ticket_list" }, at: new Date().toISOString(), label: wanted || "No reference" });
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
      await refresh(db);
      setServer(null);
      setMessage({ tone: "good", text: "Handover complete. This phone has surrendered its scanning authority; the manager can activate the replacement." });
    } catch (error) {
      setMessage({ tone: "bad", text: (error as Error).message });
      await refresh(db);
    } finally {
      setBusy(false);
    }
  }

  if (fatal) return <main className="sc-main"><p className="sc-alert sc-alert--bad">{fatal}</p></main>;
  if (!db) return <main className="sc-main"><p>Opening scanner storage…</p></main>;

  const unsynced = journal.filter((r) => !r.syncedAt).length;
  const serverStatus = server?.device.status;

  return (
    <main className="sc-main sc-scanner">
      <header className="sc-status" data-testid="scanner-status">
        <span className={`sc-dot ${online ? "sc-dot--on" : "sc-dot--off"}`} aria-hidden />
        <b data-testid="connectivity">{online ? "Online" : "Offline — scans are saved on this phone"}</b>
        <span>Saved scans: {journal.length} · Not yet sent: <b data-testid="unsynced-count">{unsynced}</b></span>
        <span className="sc-muted">Storage: {persistence === "granted" ? "persistent" : persistence === "unsupported" ? "persistence unavailable" : "may be cleared by the browser"}</span>
      </header>

      {message ? <p className={`sc-alert sc-alert--${message.tone}`} role="status">{message.text}</p> : null}

      {!device ? <Register onRegister={register} busy={busy} /> : null}

      {device ? (
        <section className="sc-card">
          <h2>{stored?.event.title ?? server?.event.title ?? "Registered phone"}</h2>
          <p className="sc-muted">
            {device.label} · {device.deviceId.slice(0, 8)} · server status: <b data-testid="server-device-status">{serverStatus ?? (online ? "…" : "unknown while offline")}</b>
            {device.disabledAt ? <> · <b>disabled on this phone</b></> : null}
          </p>
          {stored && pack ? (
            <p data-testid="pack-status">
              Pack v{pack.packVersion} · {pack.tickets.size} tickets · valid until {new Date(pack.validUntil).toLocaleString("en-GB")} ·{" "}
              {stored.acknowledgedAt ? "acknowledged to the server" : "not yet acknowledged to the server"}
            </p>
          ) : <p>No pack installed.</p>}
          {server && server.device.latestPackVersion && pack && server.device.latestPackVersion > pack.packVersion ? (
            <p className="sc-alert sc-alert--info">A newer pack (v{server.device.latestPackVersion}) is recorded on the server. This phone is still using v{pack.packVersion} until you download it.</p>
          ) : null}
          <div className="sc-row">
            <button type="button" className="sc-button sc-button--secondary" onClick={() => void downloadPack()} disabled={busy || !!device.disabledAt}>
              Download pack
            </button>
            <button type="button" className="sc-button sc-button--secondary" onClick={() => void sync()} disabled={busy}>Synchronise now</button>
          </div>
        </section>
      ) : null}

      {device && pack && !device.disabledAt ? (
        <section className="sc-card" aria-labelledby="h-scan">
          <h2 id="h-scan">Scan</h2>
          <ResultCard result={result} />
          <CameraScanner onText={(t) => void onScannedText(t, "CAMERA")} />
          <ScannerInput onSubmit={(t) => void onScannedText(t, "SCANNER_INPUT")} />
          <ManualReference onSubmit={(r) => void onManualReference(r)} />
        </section>
      ) : null}

      {device ? (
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

function Register({ onRegister, busy }: { onRegister: (eventId: string, label: string) => void; busy: boolean }) {
  const [events, setEvents] = useState<{ id: string; title: string; startsAt: string }[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/events-scanner/staff-events", { cache: "no-store" })
      .then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.message); setEvents(b.items); })
      .catch((e) => setProblem(e.message ?? "Could not load events. Registration needs a connection."));
  }, []);
  return (
    <section className="sc-card">
      <h2>Register this phone</h2>
      {problem ? <p className="sc-alert sc-alert--bad">{problem}</p> : null}
      <form className="sc-form" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onRegister(String(f.get("eventId")), String(f.get("label")));
      }}>
        <label className="sc-field">Event
          <select name="eventId" required>{(events ?? []).map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select>
        </label>
        <label className="sc-field">Name for this phone<input name="label" required maxLength={80} defaultValue="Door phone" /></label>
        <button type="submit" className="sc-button sc-button--primary" disabled={busy || !events?.length}>Register</button>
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
