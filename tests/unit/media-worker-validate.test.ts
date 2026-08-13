// The media worker's request validation — SSRF gate and payload parsing.
//
// The worker runs inside Google's network, one hop from the metadata server, and
// fetches URLs it is handed. Everything below is about making "fetch what you're
// told" safe, and about refusing a payload that does not look exactly like the
// one the dispatcher mints.
//
// The worker is plain JS on purpose (it ships in its own container, with no
// Next.js and no TypeScript build), so this imports it directly.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
// Plain JS module in services/, deliberately not TypeScript — it ships in its
// own container with no build step.
import { isSafeStorageUrl, isSafeCallbackUrl, parseProcessRequest } from "../../services/media-processor/src/validate.js";

const STORAGE_HOST = "kslhjgbvivxtgbeikpsr.supabase.co";
const CALLBACK_HOST = "accqui.com";

beforeEach(() => {
  process.env.ALLOWED_STORAGE_HOSTS = STORAGE_HOST;
  process.env.ALLOWED_CALLBACK_HOSTS = CALLBACK_HOST;
});
afterEach(() => {
  delete process.env.ALLOWED_STORAGE_HOSTS;
  delete process.env.ALLOWED_CALLBACK_HOSTS;
});

describe("the SSRF gate", () => {
  it("accepts the configured storage host over https", () => {
    expect(isSafeStorageUrl(`https://${STORAGE_HOST}/storage/v1/object/sign/x?token=abc`)).toBe(true);
  });

  it("refuses plaintext http", () => {
    expect(isSafeStorageUrl(`http://${STORAGE_HOST}/x`)).toBe(false);
  });

  it("refuses the cloud metadata server, in every spelling", () => {
    expect(isSafeStorageUrl("https://metadata.google.internal/computeMetadata/v1/")).toBe(false);
    expect(isSafeStorageUrl("https://metadata/computeMetadata/v1/")).toBe(false);
    expect(isSafeStorageUrl("https://169.254.169.254/computeMetadata/v1/")).toBe(false);
  });

  it("refuses loopback and private ranges", () => {
    expect(isSafeStorageUrl("https://localhost/x")).toBe(false);
    expect(isSafeStorageUrl("https://evil.localhost/x")).toBe(false);
    expect(isSafeStorageUrl("https://127.0.0.1/x")).toBe(false);
    expect(isSafeStorageUrl("https://10.0.0.5/x")).toBe(false);
    expect(isSafeStorageUrl("https://192.168.1.1/x")).toBe(false);
    expect(isSafeStorageUrl("https://[::1]/x")).toBe(false);
  });

  it("refuses credentials embedded in the URL", () => {
    expect(isSafeStorageUrl(`https://user:pass@${STORAGE_HOST}/x`)).toBe(false);
  });

  it("refuses a host that merely looks like the allowed one", () => {
    expect(isSafeStorageUrl(`https://${STORAGE_HOST}.evil.com/x`)).toBe(false);
    expect(isSafeStorageUrl("https://not-kslhjgbvivxtgbeikpsr.supabase.co/x")).toBe(false);
  });

  it("refuses junk that is not a URL at all", () => {
    expect(isSafeStorageUrl("")).toBe(false);
    expect(isSafeStorageUrl("not a url")).toBe(false);
    expect(isSafeStorageUrl(null)).toBe(false);
    expect(isSafeStorageUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeStorageUrl("gs://bucket/object")).toBe(false);
  });

  it("keeps STORAGE and CALLBACK allowlists separate", () => {
    // This separation is not cosmetic: one list names the Supabase project that
    // holds evidence, the other names our own application. Sharing a single list
    // would either reject every callback or force the storage list to admit a
    // host that must never serve evidence bytes.
    expect(isSafeCallbackUrl(`https://${CALLBACK_HOST}/api/internal/media-processing-callback`)).toBe(true);
    expect(isSafeStorageUrl(`https://${CALLBACK_HOST}/api/internal/media-processing-callback`)).toBe(false);
    expect(isSafeCallbackUrl(`https://${STORAGE_HOST}/storage/v1/object/x`)).toBe(false);
  });

  it("still applies the generic hardening when no allowlist is configured", () => {
    delete process.env.ALLOWED_CALLBACK_HOSTS;
    expect(isSafeCallbackUrl("https://metadata.google.internal/x")).toBe(false);
    expect(isSafeCallbackUrl("https://127.0.0.1/x")).toBe(false);
    expect(isSafeCallbackUrl("https://anything.example.com/x")).toBe(true);
  });
});

const validRequest = () => ({
  jobId: "11111111-1111-4111-8111-111111111111",
  mediaId: "22222222-2222-4222-8222-222222222222",
  processingContractVersion: 1,
  inputUrl: `https://${STORAGE_HOST}/storage/v1/object/sign/a?token=t`,
  posterUpload: { url: `https://${STORAGE_HOST}/storage/v1/object/upload/sign/p?token=t`, path: "properties/p/poster-v1.webp", contentType: "image/webp" },
  analysisUpload: { url: `https://${STORAGE_HOST}/storage/v1/object/upload/sign/a?token=t`, path: "properties/p/analysis-v1.mp4", contentType: "video/mp4" },
  callbackUrl: `https://${CALLBACK_HOST}/api/internal/media-processing-callback`,
  callbackToken: "a".repeat(64),
  expected: { container: "webm", videoCodec: "vp8", durationMs: 5500, sizeBytes: 79117 },
});

describe("the dispatch payload", () => {
  it("accepts the shape the dispatcher actually mints", () => {
    expect(() => parseProcessRequest(validRequest())).not.toThrow();
  });

  it("refuses an unknown field rather than ignoring it", () => {
    // Silently dropping unknown fields is how a contract drifts without anyone
    // noticing which side changed.
    expect(() => parseProcessRequest({ ...validRequest(), supabaseServiceRoleKey: "x" })).toThrow();
    expect(() => parseProcessRequest({ ...validRequest(), propertyAddress: "1 High St" })).toThrow();
  });

  it("refuses a contract version the worker does not speak", () => {
    expect(() => parseProcessRequest({ ...validRequest(), processingContractVersion: 2 })).toThrow();
    expect(() => parseProcessRequest({ ...validRequest(), processingContractVersion: "1" })).toThrow();
  });

  it("refuses non-UUID identifiers", () => {
    expect(() => parseProcessRequest({ ...validRequest(), jobId: "../../etc" })).toThrow();
    expect(() => parseProcessRequest({ ...validRequest(), mediaId: "" })).toThrow();
  });

  it("refuses an upload path containing traversal", () => {
    const r = validRequest();
    r.posterUpload.path = "properties/../../../other/poster-v1.webp";
    expect(() => parseProcessRequest(r)).toThrow();
  });

  it("refuses a weak or absent callback token", () => {
    expect(() => parseProcessRequest({ ...validRequest(), callbackToken: "short" })).toThrow();
    expect(() => parseProcessRequest({ ...validRequest(), callbackToken: "" })).toThrow();
  });

  it("refuses an input URL that would leave the allowlist", () => {
    expect(() => parseProcessRequest({ ...validRequest(), inputUrl: "https://169.254.169.254/" })).toThrow();
  });

  it("refuses a callback URL pointed at a host we do not own", () => {
    expect(() => parseProcessRequest({ ...validRequest(), callbackUrl: "https://attacker.example.com/collect" })).toThrow();
  });

  it("refuses an unexpected key inside `expected`", () => {
    const r = validRequest() as Record<string, unknown>;
    r.expected = { container: "webm", propertyId: "leak" };
    expect(() => parseProcessRequest(r)).toThrow();
  });
});
