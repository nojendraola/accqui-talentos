"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ESSENTIAL_NOTICE_KEY, ESSENTIAL_NOTICE_VERSION, validEssentialAcknowledgement } from "@/lib/legal/essential-storage";

const EVENT = "accqui-essential-notice-change";
let dismissedForPageSession = false;
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(EVENT, callback);
  return () => { window.removeEventListener("storage", callback); window.removeEventListener(EVENT, callback); };
}
function getSnapshot() {
  try { return validEssentialAcknowledgement(window.localStorage.getItem(ESSENTIAL_NOTICE_KEY), Date.now()); }
  catch { return false; }
}
function acknowledge() {
  dismissedForPageSession = true;
  try { window.localStorage.setItem(ESSENTIAL_NOTICE_KEY, JSON.stringify({ version: ESSENTIAL_NOTICE_VERSION, kind: "notice-only", at: Date.now() })); }
  catch { /* A blocked preference store must never block the service. */ }
  window.dispatchEvent(new Event(EVENT));
}
function getNoticeSnapshot() { return dismissedForPageSession || getSnapshot(); }
function resetNotice(): boolean {
  dismissedForPageSession = false;
  let removed = false;
  try { window.localStorage.removeItem(ESSENTIAL_NOTICE_KEY); removed = window.localStorage.getItem(ESSENTIAL_NOTICE_KEY) === null; }
  catch { /* Report the failed preference update, not an invented success. */ }
  window.dispatchEvent(new Event(EVENT));
  return removed;
}

export function EssentialCookieNotice() {
  const hidden = useSyncExternalStore(subscribe, getNoticeSnapshot, () => true);
  if (hidden) return null;
  return <aside className="essential-notice" aria-label="Essential storage information"><p>We use necessary storage for sign-in and secure actions. No optional tracking permission is requested. <Link href="/cookies">Cookie information &amp; settings</Link>.</p><button type="button" onClick={acknowledge}>Got it</button></aside>;
}

export function CookieSettings() {
  const stored = useSyncExternalStore(subscribe, getSnapshot, () => false);
  const [message, setMessage] = useState("");
  return <section className="legal-cookie-settings" aria-labelledby="cookie-settings-heading"><h2 id="cookie-settings-heading">This device’s settings</h2><p>Optional analytics: not enabled. Advertising trackers: not enabled.</p><p>Notice acknowledgement: {stored ? "saved on this device" : "not saved"}.</p>
    <button type="button" onClick={() => { acknowledge(); setMessage(getSnapshot() ? "Essential-only notice acknowledged. No optional tracking was enabled." : "Storage is blocked. Essential-only remains the default."); }}>Keep essential only</button>
    <button type="button" onClick={() => setMessage(resetNotice() ? "Notice reset. No optional tracking was enabled." : "This browser could not reset the saved notice. You can clear site storage in browser settings. No optional tracking was enabled.")}>Reset notice</button>
    <p role="status" aria-live="polite">{message}</p>
  </section>;
}
