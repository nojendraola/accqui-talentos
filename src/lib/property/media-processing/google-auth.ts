import "server-only";

// Netlify → Cloud Run identity. SERVER-ONLY, enforced by the import above.
//
// ── THE DECISION THIS IMPLEMENTS, AND ITS COST ────────────────────────────
// Netlify has no Google metadata server, so Application Default Credentials do
// not exist there. Workload Identity Federation is the right long-term answer,
// but it needs the runtime to expose an OIDC token and Netlify's documentation
// does not establish that Functions do. We are not designing around an
// unverified capability, so Phase 1 uses the documented external-workload
// fallback: a dedicated service-account credential held only in Netlify's
// server-side environment.
//
// What that credential can do is deliberately tiny. The dispatcher identity
// holds `roles/run.invoker` on ONE Cloud Run service and nothing else — no
// storage, no IAM, no secrets, no other service. If it leaked, the attacker
// could cause that one worker to run. They could not read a single piece of
// renter evidence, because evidence access comes from Supabase-signed
// capabilities this identity never sees.
//
// The long-lived key never leaves Netlify. What reaches Cloud Run is a
// short-lived Google-signed ID token minted from it.
//
// MIGRATION PATH: when Netlify exposes a workload OIDC token, replace
// `loadCredential` with a WIF external-account config and delete the key. The
// rest of this module is unchanged.

import { GoogleAuth } from "google-auth-library";

const CREDENTIALS_ENV = "GCP_MEDIA_DISPATCHER_CREDENTIALS";
const SERVICE_URL_ENV = "MEDIA_PROCESSOR_URL";

/**
 * A pre-minted Google ID token, for verification runs only.
 *
 * accqui.com enforces `constraints/iam.managed.disableServiceAccountKeyCreation`
 * org-wide, so the dispatcher credential above cannot be created at all today.
 * This lets the pipeline be proven end-to-end against the real private service
 * with a real Google-signed token minted out of band (`gcloud auth
 * print-identity-token --impersonate-service-account=... --audiences=<service>`).
 *
 * It is NOT a fallback. It is used only when explicitly set, and never when
 * `loadCredential()` merely fails — a silent downgrade to a weaker auth path is
 * worse than not dispatching at all. Tokens live one hour, so it is minted per
 * run and never persisted.
 */
const DEV_ID_TOKEN_ENV = "GCP_MEDIA_DISPATCHER_ID_TOKEN";

export interface DispatchTarget {
  /** Cloud Run service URL; also the ID-token audience Google requires. */
  url: string;
}

/**
 * Read the dispatcher credential.
 *
 * Base64-encoded service-account JSON: a single opaque env value, so a
 * multi-line PEM cannot be mangled by whitespace handling on the way into
 * Netlify's environment. Never logged, never returned, never sent to Cloud Run.
 */
function loadCredential(): Record<string, unknown> | null {
  const raw = process.env[CREDENTIALS_ENV];
  if (!raw) return null;
  try {
    const json = raw.trim().startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as Record<string, unknown>;
  } catch {
    // Deliberately silent about the content — a parse failure must not put any
    // fragment of a private key into a log line.
    console.error("[media-processing] dispatcher credential could not be parsed");
    return null;
  }
}

export function mediaProcessorUrl(): string | null {
  const url = process.env[SERVICE_URL_ENV];
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Is dispatch possible at all?
 *
 * Callers use this to skip cleanly rather than throw. A missing credential must
 * degrade to "no processing", never to a failed video finalisation.
 */
export function isDispatchConfigured(): boolean {
  if (mediaProcessorUrl() === null) return false;
  return loadCredential() !== null || devIdToken() !== null;
}

function devIdToken(): string | null {
  const t = process.env[DEV_ID_TOKEN_ENV]?.trim();
  return t && t.length > 0 ? t : null;
}

let cachedAuth: GoogleAuth | null = null;

function authClient(credentials: Record<string, unknown>): GoogleAuth {
  // The library caches and refreshes the short-lived ID token internally; we do
  // not build a second cache, and we never persist a token to the database, a
  // cookie, or the browser.
  cachedAuth ??= new GoogleAuth({ credentials });
  return cachedAuth;
}

export type DispatchResult =
  | { ok: true; status: number; workerRequestId: string | null }
  | { ok: false; reason: "NOT_CONFIGURED" | "AUTH_FAILED" | "WORKER_REJECTED" | "NETWORK"; status?: number };

/**
 * Invoke the private Cloud Run worker with a Google-signed ID token.
 *
 * The payload is metadata only. Video bytes travel by signed URL, so nothing
 * large — and nothing about the property or the renter — passes through here.
 */
export async function invokeMediaProcessor(payload: unknown): Promise<DispatchResult> {
  const url = mediaProcessorUrl();
  if (!url) return { ok: false, reason: "NOT_CONFIGURED" };

  const credentials = loadCredential();
  const injected = devIdToken();
  // The real credential always wins. The injected token is reachable only when
  // no credential exists AND it was set deliberately.
  if (!credentials && !injected) return { ok: false, reason: "NOT_CONFIGURED" };

  let bearer: string;
  if (credentials) {
    try {
      // Audience is the service URL, as Cloud Run requires.
      const client = await authClient(credentials).getIdTokenClient(url);
      const headers = await client.getRequestHeaders(url);
      const authHeader =
        headers instanceof Headers ? headers.get("authorization") : (headers as Record<string, string>).authorization;
      if (!authHeader) throw new Error("no authorization header");
      bearer = authHeader;
    } catch {
      console.error("[media-processing] could not obtain a Google ID token");
      return { ok: false, reason: "AUTH_FAILED" };
    }
  } else {
    bearer = `Bearer ${injected}`;
  }

  try {
    const controller = new AbortController();
    // The worker answers 202 immediately and transcodes afterwards, so this
    // never waits on FFmpeg.
    const timer = setTimeout(() => controller.abort(), 30_000);
    let res: Response;
    try {
      res = await fetch(`${url}/process`, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", authorization: bearer },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      console.error("[media-processing] worker rejected dispatch", { status: res.status });
      return { ok: false, reason: "WORKER_REJECTED", status: res.status };
    }
    const body = (await res.json().catch(() => null)) as { workerRequestId?: unknown } | null;
    return {
      ok: true,
      status: res.status,
      workerRequestId: typeof body?.workerRequestId === "string" ? body.workerRequestId : null,
    };
  } catch {
    console.error("[media-processing] worker dispatch failed");
    return { ok: false, reason: "NETWORK" };
  }
}
