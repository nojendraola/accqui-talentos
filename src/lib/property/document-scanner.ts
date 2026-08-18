// The malware scanner seam for tenancy documents. SERVER-ONLY.
//
// A document is scanned OUT OF PROCESS: finalisation transitions the row to
// SCANNING and ENQUEUES exactly one scan job against a Cloud Run scanner; the
// scanner later calls the OIDC-verified callback with the verdict, and only a
// CLEAN verdict promotes the object into the clean bucket and flips the row to
// READY. This module is the enqueue side.
//
// ── THE LIVE ADAPTER IS DELIBERATELY DARK ───────────────────────────────────
// The scanner runs on Cloud Run and must authenticate with keyless OIDC /
// Workload Identity (the org forbids service-account keys, and Netlify→Cloud Run
// production identity is UNRESOLVED). Until that exists, `documentScanner()`
// returns an adapter whose `available` is false and whose `enqueue` returns
// SCANNER_UNAVAILABLE. Finalisation must FAIL CLOSED on that — a document is
// NEVER promoted or marked READY because the scanner could not be reached.

import "server-only";

import type { DocumentMime } from "./documents";

export interface ScanJob {
  documentId: string;
  propertyId: string;
  /** The quarantine bucket the object lives in. */
  bucket: string;
  objectPath: string;
  sha256: string;
  sizeBytes: number;
  mimeType: DocumentMime;
}

export type ScanEnqueueResult =
  | { ok: true }
  | { ok: false; reason: "SCANNER_UNAVAILABLE" | "ENQUEUE_FAILED" };

export interface DocumentScanner {
  /** True only when a real scanner is configured AND reachable-by-identity. */
  readonly available: boolean;
  /**
   * Enqueue exactly one scan job. Idempotent by document id at the scanner: a
   * re-enqueue for the same document must not start a second independent scan.
   */
  enqueue(job: ScanJob): Promise<ScanEnqueueResult>;
}

export const DOCUMENT_SCANNER_URL_ENV = "PROPERTY_DOCUMENTS_SCANNER_URL";

/**
 * Is a live scanner configured at all? This is NOT sufficient to run it — the
 * keyless identity to call Cloud Run must also exist — but if the URL is unset
 * there is definitively no scanner, so we stay dark.
 */
export function isDocumentScannerConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env[DOCUMENT_SCANNER_URL_ENV]);
}

/**
 * The always-unavailable scanner. This is what production runs today: it refuses
 * every enqueue, which finalisation turns into a fail-closed "scan could not be
 * started" — never a promotion.
 */
class UnavailableScanner implements DocumentScanner {
  readonly available = false;
  async enqueue(): Promise<ScanEnqueueResult> {
    return { ok: false, reason: "SCANNER_UNAVAILABLE" };
  }
}

/**
 * A caller that can obtain a keyless OIDC identity token whose audience is the
 * scanner URL, and POST the job. Injected so the live adapter is testable and so
 * this module never hard-depends on a specific identity mechanism — the one that
 * works on Netlify→Cloud Run is still being resolved.
 */
export interface ScannerTransport {
  /** POST the job to `url`, authenticated by a keyless identity token. */
  post(url: string, job: ScanJob): Promise<{ ok: boolean }>;
}

/**
 * The live Cloud Run adapter. It is wired end-to-end but stays OFF unless a
 * transport is supplied AND the URL is configured — the transport is what
 * carries the keyless identity, and none is wired into `documentScanner()` yet,
 * so production resolves to {@link UnavailableScanner}. When keyless identity is
 * resolved, a transport is injected here and nothing else changes.
 */
export class CloudRunDocumentScanner implements DocumentScanner {
  constructor(
    private readonly url: string,
    private readonly transport: ScannerTransport,
  ) {}

  get available(): boolean {
    return Boolean(this.url);
  }

  async enqueue(job: ScanJob): Promise<ScanEnqueueResult> {
    if (!this.available) return { ok: false, reason: "SCANNER_UNAVAILABLE" };
    try {
      const res = await this.transport.post(this.url, job);
      return res.ok ? { ok: true } : { ok: false, reason: "ENQUEUE_FAILED" };
    } catch {
      return { ok: false, reason: "ENQUEUE_FAILED" };
    }
  }
}

const unavailableScanner = new UnavailableScanner();

/**
 * The active scanner. Returns the dark {@link UnavailableScanner} until keyless
 * identity is resolved and a {@link ScannerTransport} is wired in here. Do NOT
 * make this return a live adapter as a side effect of any other change: that is
 * a production-blocker gate (see the runbook), not a code detail.
 */
export function documentScanner(): DocumentScanner {
  return unavailableScanner;
}
