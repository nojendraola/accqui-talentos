// Offline scanner pack verification (Web Crypto) — the browser twin of the
// service's src/scanner-pack.js, checked against the same vectors
// (services/events-ticketing/test/fixtures/pack-vectors.json).
//
// A pack is the signed ticket list a scanning device installs while online.
// This file VERIFIES one; it does not fetch, store or install it, and it does
// not decide when a pack may be prepared or how long it may live. The pack
// states its own validity window, and admission (./admission.ts) enforces that
// window. The sales cutoff, checkout window and pack freshness/expiry values
// are not approved and appear nowhere here.
//
// Order of checks (identical to the service):
//   shape → trust domain → key in that domain → ticket list count and hash
//   → signature → intended scanner

import type { TrustDomain, TrustedKey } from "./verify-credential";

export type PackTicketState = "ADMISSIBLE" | "ADMITTED";

export interface VerifiedPack {
  trustDomain: TrustDomain;
  keyId: string;
  eventId: string;
  scannerId: string;
  packVersion: number;
  authorityEpoch: number;
  preparedAt: string;
  validFrom: string;
  validUntil: string;
  /** Ticket id -> the state the SERVER had recorded when the pack was prepared. */
  tickets: ReadonlyMap<string, PackTicketState>;
}

export type PackRejection =
  | "malformed"
  | "invalid_window"
  | "untrusted_trust_domain"
  | "unknown_key"
  | "ticket_list_mismatch"
  | "bad_signature"
  | "wrong_scanner";

const DOMAIN_CODE: Record<TrustDomain, string> = { DEVELOPMENT: "DEV", PRODUCTION: "PRD" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY_ID = /^(dev|prd)-[0-9a-f]{16}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const MAX_INT = 2_147_483_647;
const MAX_TICKETS = 1_000_000;
const STATES: readonly string[] = ["ADMISSIBLE", "ADMITTED"];
const FIELDS = ["format", "trustDomain", "keyId", "eventId", "scannerId", "packVersion", "authorityEpoch",
  "preparedAt", "validFrom", "validUntil", "ticketCount", "ticketsSha256", "tickets", "signature"];

const isTimestamp = (v: unknown): v is string => typeof v === "string" && TIMESTAMP.test(v)
  && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;
const isCounter = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_INT;

function subtle(): SubtleCrypto {
  const api = globalThis.crypto?.subtle;
  if (!api) throw new Error("Web Crypto (crypto.subtle) is not available; verification cannot run");
  return api;
}

function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Canonical ticket list lines, or null if the list is not already canonical. */
function ticketLines(tickets: unknown): string[] | null {
  if (!Array.isArray(tickets) || tickets.length > MAX_TICKETS) return null;
  const lines: string[] = [];
  let previous = "";
  for (const t of tickets) {
    if (typeof t !== "object" || t === null || Object.keys(t).length !== 2) return null;
    const { ticketId, state } = t as { ticketId?: unknown; state?: unknown };
    if (typeof ticketId !== "string" || !UUID.test(ticketId) || typeof state !== "string" || !STATES.includes(state)) return null;
    if (ticketId <= previous) return null;
    previous = ticketId;
    lines.push(`${ticketId}|${state}`);
  }
  return lines;
}

/** Verify a pack document for this scanner. Never throws for a bad pack. */
export async function verifyScannerPack(
  document: unknown,
  options: { trustDomain: TrustDomain; keys: Map<string, TrustedKey>; scannerId: string },
): Promise<{ ok: true; pack: VerifiedPack } | { ok: false; reason: PackRejection }> {
  if (typeof document !== "object" || document === null || Array.isArray(document)) return { ok: false, reason: "malformed" };
  const d = document as Record<string, unknown>;
  const names = Object.keys(d);
  if (names.length !== FIELDS.length || !FIELDS.every((f) => names.includes(f))) return { ok: false, reason: "malformed" };
  if (d.format !== "ACQP1" || (d.trustDomain !== "DEVELOPMENT" && d.trustDomain !== "PRODUCTION")
      || typeof d.keyId !== "string" || !KEY_ID.test(d.keyId)
      || typeof d.eventId !== "string" || !UUID.test(d.eventId)
      || typeof d.scannerId !== "string" || !UUID.test(d.scannerId)
      || !isCounter(d.packVersion) || !isCounter(d.authorityEpoch)
      || !isTimestamp(d.preparedAt) || !isTimestamp(d.validFrom) || !isTimestamp(d.validUntil)) {
    return { ok: false, reason: "malformed" };
  }
  if (Date.parse(d.validFrom) >= Date.parse(d.validUntil) || Date.parse(d.preparedAt) >= Date.parse(d.validUntil)) {
    return { ok: false, reason: "invalid_window" };
  }
  if (!Number.isInteger(d.ticketCount) || (d.ticketCount as number) < 0
      || typeof d.ticketsSha256 !== "string" || !SHA256_HEX.test(d.ticketsSha256)
      || typeof d.signature !== "string" || !SIGNATURE.test(d.signature)) {
    return { ok: false, reason: "malformed" };
  }
  const lines = ticketLines(d.tickets);
  if (!lines) return { ok: false, reason: "malformed" };
  const trustDomain = d.trustDomain as TrustDomain;
  if (trustDomain !== options.trustDomain) return { ok: false, reason: "untrusted_trust_domain" };
  const key = options.keys.get(d.keyId);
  if (!key || key.trustDomain !== options.trustDomain) return { ok: false, reason: "unknown_key" };

  const encoder = new TextEncoder();
  const digest = new Uint8Array(await subtle().digest("SHA-256", encoder.encode(lines.join("\n"))));
  const listHash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  if (lines.length !== d.ticketCount || listHash !== d.ticketsSha256) return { ok: false, reason: "ticket_list_mismatch" };

  const header = encoder.encode(["ACQP1", DOMAIN_CODE[trustDomain], d.keyId, d.eventId, d.scannerId,
    String(d.packVersion), String(d.authorityEpoch), d.preparedAt, d.validFrom, d.validUntil,
    String(d.ticketCount), d.ticketsSha256].join("|"));
  const signature = base64UrlToBytes(d.signature);
  if (signature.length !== 64) return { ok: false, reason: "malformed" };
  const valid = await subtle().verify({ name: "ECDSA", hash: "SHA-256" }, key.cryptoKey, signature, header);
  if (!valid) return { ok: false, reason: "bad_signature" };
  if (d.scannerId !== options.scannerId) return { ok: false, reason: "wrong_scanner" };

  const tickets = new Map<string, PackTicketState>(
    (d.tickets as { ticketId: string; state: PackTicketState }[]).map((t) => [t.ticketId, t.state]));
  return {
    ok: true,
    pack: {
      trustDomain, keyId: d.keyId, eventId: d.eventId, scannerId: d.scannerId,
      packVersion: d.packVersion, authorityEpoch: d.authorityEpoch,
      preparedAt: d.preparedAt, validFrom: d.validFrom, validUntil: d.validUntil, tickets,
    },
  };
}
