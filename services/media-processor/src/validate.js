// Strict boundary validation for the media processor.
//
// ── WHY HAND-ROLLED, AND WHY STRICT ───────────────────────────────────────
// This runs at an external service boundary. Accqui generates the payload, but
// "we wrote the caller" is not a security property — the worker is reachable by
// anything holding a Google ID token for it, and a bug on the calling side must
// not become arbitrary behaviour here. Unknown fields are rejected rather than
// ignored, so a payload that drifts from the contract fails loudly instead of
// being half-understood.

/** The one contract this build speaks. Mismatch fails closed. */
export const MEDIA_PROCESSING_CONTRACT_VERSION = 1;

export const ERROR_CODES = {
  INPUT_DOWNLOAD_FAILED: "INPUT_DOWNLOAD_FAILED",
  INPUT_INVALID: "INPUT_INVALID",
  FFPROBE_FAILED: "FFPROBE_FAILED",
  POSTER_FAILED: "POSTER_FAILED",
  TRANSCODE_FAILED: "TRANSCODE_FAILED",
  OUTPUT_UPLOAD_FAILED: "OUTPUT_UPLOAD_FAILED",
  CONTRACT_MISMATCH: "CONTRACT_MISMATCH",
  CALLBACK_FAILED: "CALLBACK_FAILED",
  TIMEOUT: "TIMEOUT",
  BAD_REQUEST: "BAD_REQUEST",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Hosts the worker will talk to.
 *
 * Set from the environment at deploy time so the allowlist follows the actual
 * Supabase project rather than being guessed here.
 */
function hostList(envName) {
  return String(process.env[envName] ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Storage and callback have SEPARATE allowlists, because they are separate
 * trust decisions: one names the Supabase project the evidence lives in, the
 * other names our own application host. Sharing a single list would either
 * reject every callback (the storage list does not contain accqui.com) or force
 * the storage list to be widened to include a host that must never serve
 * evidence bytes. Both default to open-but-hardened when unset, so a missing
 * variable degrades to the generic SSRF gate rather than to a total outage.
 */

/**
 * SSRF gate.
 *
 * A worker that fetches whatever URL it is handed is a request-forgery proxy
 * sitting inside Google's network, one hop from the metadata server. Protocol,
 * host shape and literal-IP targets are all checked — the fact that Accqui
 * minted the URL does not remove the boundary.
 */
function isSafeExternalUrl(raw, allowed) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;

  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (host === "metadata.google.internal" || host === "metadata") return false;

  // Literal IPs are never a legitimate storage host for us, and are how the
  // link-local metadata endpoint and RFC1918 ranges get reached.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  if (host.includes(":")) return false; // bare IPv6 literal
  if (u.username || u.password) return false;

  if (allowed.length > 0 && !allowed.includes(host)) return false;

  return true;
}

/** The signed Supabase read/write endpoints, and nothing else. */
export function isSafeStorageUrl(raw) {
  return isSafeExternalUrl(raw, hostList("ALLOWED_STORAGE_HOSTS"));
}

/** Our own callback endpoint, and nothing else. */
export function isSafeCallbackUrl(raw) {
  return isSafeExternalUrl(raw, hostList("ALLOWED_CALLBACK_HOSTS"));
}

function fail(message) {
  const e = new Error(message);
  e.code = ERROR_CODES.BAD_REQUEST;
  return e;
}

/**
 * Validate the processing request.
 *
 * Returns a frozen, narrowed object. Throws on anything unexpected — including
 * fields we did not ask for, which would otherwise be a channel for smuggling
 * privileged instructions past a caller that thinks it controls the payload.
 */
export function parseProcessRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw fail("body must be an object");
  }

  const allowedKeys = new Set([
    "jobId",
    "mediaId",
    "processingContractVersion",
    "inputUrl",
    "posterUpload",
    "analysisUpload",
    "callbackUrl",
    "callbackToken",
    "expected",
  ]);
  for (const key of Object.keys(body)) {
    if (!allowedKeys.has(key)) throw fail(`unexpected field: ${key}`);
  }

  const { jobId, mediaId, processingContractVersion, inputUrl, posterUpload, analysisUpload, callbackUrl, callbackToken, expected } = body;

  if (!UUID_RE.test(String(jobId ?? ""))) throw fail("jobId must be a uuid");
  if (!UUID_RE.test(String(mediaId ?? ""))) throw fail("mediaId must be a uuid");

  if (processingContractVersion !== MEDIA_PROCESSING_CONTRACT_VERSION) {
    const e = new Error(
      `contract mismatch: worker speaks ${MEDIA_PROCESSING_CONTRACT_VERSION}, request says ${processingContractVersion}`,
    );
    e.code = ERROR_CODES.CONTRACT_MISMATCH;
    throw e;
  }

  if (!isSafeStorageUrl(inputUrl)) throw fail("inputUrl rejected");
  const poster = parseUpload(posterUpload, "posterUpload");
  const analysis = parseUpload(analysisUpload, "analysisUpload");

  if (!isSafeCallbackUrl(callbackUrl)) throw fail("callbackUrl rejected");
  if (typeof callbackToken !== "string" || callbackToken.length < 32 || callbackToken.length > 256) {
    throw fail("callbackToken rejected");
  }

  const exp = expected && typeof expected === "object" && !Array.isArray(expected) ? expected : {};
  for (const key of Object.keys(exp)) {
    if (!["container", "videoCodec", "durationMs", "sizeBytes"].includes(key)) {
      throw fail(`unexpected expected.${key}`);
    }
  }

  return Object.freeze({
    jobId: String(jobId),
    mediaId: String(mediaId),
    processingContractVersion,
    inputUrl: String(inputUrl),
    posterUpload: poster,
    analysisUpload: analysis,
    callbackUrl: String(callbackUrl),
    callbackToken: String(callbackToken),
    expected: Object.freeze({
      container: typeof exp.container === "string" ? exp.container : null,
      videoCodec: typeof exp.videoCodec === "string" ? exp.videoCodec : null,
      durationMs: Number.isFinite(Number(exp.durationMs)) ? Number(exp.durationMs) : null,
      sizeBytes: Number.isFinite(Number(exp.sizeBytes)) ? Number(exp.sizeBytes) : null,
    }),
  });
}

function parseUpload(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw fail(`${label} missing`);
  for (const key of Object.keys(value)) {
    if (!["url", "path", "contentType"].includes(key)) throw fail(`unexpected ${label}.${key}`);
  }
  if (!isSafeStorageUrl(value.url)) throw fail(`${label}.url rejected`);
  if (typeof value.path !== "string" || value.path.length === 0 || value.path.includes("..")) {
    throw fail(`${label}.path rejected`);
  }
  if (typeof value.contentType !== "string") throw fail(`${label}.contentType rejected`);
  return Object.freeze({ url: String(value.url), path: value.path, contentType: value.contentType });
}

/**
 * Strip anything that could carry a credential out of text bound for a log.
 *
 * FFmpeg echoes its input arguments on error, and those arguments contain signed
 * URLs with tokens in the query string. Logging stderr verbatim would put a live
 * capability into Cloud Logging.
 */
export function sanitize(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/https?:\/\/[^\s"']+/g, "[url-redacted]")
    .replace(/token=[^\s&"']+/gi, "token=[redacted]")
    .slice(0, 2000);
}
