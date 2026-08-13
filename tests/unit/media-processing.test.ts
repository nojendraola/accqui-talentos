// Deterministic media processing — PURE logic only.
//
// Scope, stated honestly: this file proves nothing about RLS, nothing about
// Cloud Run, and nothing about the callback route's database behaviour. It
// covers the decisions that are pure functions of their inputs — path
// construction, contract validation, retry classification, credential window —
// because those are the ones a wrong answer silently corrupts.
//
// The live pipeline is proven separately against real Cloud Run and real
// storage; policies are proven by scripts/verify-0033-rls.sql after 0033 lands.

import { describe, it, expect } from "vitest";
import {
  MEDIA_PROCESSING_CONTRACT_VERSION,
  DERIVATIVE_MIME,
  callbackWindowOpen,
  derivativeObjectPath,
  isCanonicalTokenHash,
  isMediaProcessingEnabled,
  isRetryableError,
  nextAttemptDelaySeconds,
  validateDerivativeReports,
  type DerivativeType,
} from "@/lib/property/media-processing/config";

const PROPERTY = "11111111-1111-4111-8111-111111111111";
const INSPECTION = "22222222-2222-4222-8222-222222222222";
const MEDIA = "33333333-3333-4333-8333-333333333333";
const OTHER_MEDIA = "44444444-4444-4444-8444-444444444444";

const paths = (mediaId = MEDIA, v = 1): Record<DerivativeType, string> => ({
  POSTER: derivativeObjectPath({ propertyId: PROPERTY, inspectionId: INSPECTION, mediaId }, "POSTER", v),
  ANALYSIS_VIDEO: derivativeObjectPath({ propertyId: PROPERTY, inspectionId: INSPECTION, mediaId }, "ANALYSIS_VIDEO", v),
});

const goodPoster = (p: string) => ({
  derivativeType: "POSTER", objectPath: p, mimeType: "image/webp",
  sizeBytes: 3316, width: 320, height: 240, durationMs: null,
  sha256: "f".repeat(64),
});
const goodAnalysis = (p: string) => ({
  derivativeType: "ANALYSIS_VIDEO", objectPath: p, mimeType: "video/mp4",
  sizeBytes: 19834, width: 320, height: 240, durationMs: 5500,
  sha256: "a".repeat(64),
});

describe("the processing flag", () => {
  it("is OFF unless explicitly enabled — evidence capture never depends on Google Cloud", () => {
    expect(isMediaProcessingEnabled({})).toBe(false);
    expect(isMediaProcessingEnabled({ PROPERTY_MEDIA_PROCESSING_ENABLED: undefined })).toBe(false);
    expect(isMediaProcessingEnabled({ PROPERTY_MEDIA_PROCESSING_ENABLED: "false" })).toBe(false);
    // Not truthy-coerced: only the exact string turns it on.
    expect(isMediaProcessingEnabled({ PROPERTY_MEDIA_PROCESSING_ENABLED: "1" })).toBe(false);
    expect(isMediaProcessingEnabled({ PROPERTY_MEDIA_PROCESSING_ENABLED: "TRUE" })).toBe(false);
    expect(isMediaProcessingEnabled({ PROPERTY_MEDIA_PROCESSING_ENABLED: "true" })).toBe(true);
  });
});

describe("derivative object paths", () => {
  it("are built from validated UUIDs only, so traversal is unrepresentable", () => {
    expect(() =>
      derivativeObjectPath({ propertyId: "../..", inspectionId: INSPECTION, mediaId: MEDIA }, "POSTER"),
    ).toThrow();
    expect(() =>
      derivativeObjectPath({ propertyId: PROPERTY, inspectionId: "", mediaId: MEDIA }, "POSTER"),
    ).toThrow();
    expect(() =>
      derivativeObjectPath({ propertyId: PROPERTY, inspectionId: INSPECTION, mediaId: "a/b" }, "POSTER"),
    ).toThrow();
  });

  it("carry the contract version, so a v2 derivative cannot overwrite a v1 one", () => {
    expect(paths(MEDIA, 1).POSTER).toContain("poster-v1.webp");
    expect(paths(MEDIA, 2).POSTER).toContain("poster-v2.webp");
    expect(paths(MEDIA, 1).POSTER).not.toBe(paths(MEDIA, 2).POSTER);
  });

  it("reject a non-positive contract version", () => {
    expect(() => derivativeObjectPath({ propertyId: PROPERTY, inspectionId: INSPECTION, mediaId: MEDIA }, "POSTER", 0)).toThrow();
    expect(() => derivativeObjectPath({ propertyId: PROPERTY, inspectionId: INSPECTION, mediaId: MEDIA }, "POSTER", 1.5)).toThrow();
  });

  it("sit under the media's own prefix", () => {
    expect(paths().ANALYSIS_VIDEO).toBe(
      `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/analysis-v1.mp4`,
    );
  });
});

describe("the callback's derivative validation", () => {
  it("accepts exactly the two derivatives at their assigned paths", () => {
    const p = paths();
    const r = validateDerivativeReports([goodPoster(p.POSTER), goodAnalysis(p.ANALYSIS_VIDEO)], p);
    expect(r.ok).toBe(true);
  });

  it("REFUSES a path belonging to another media item — the compromised-worker case", () => {
    const p = paths();
    const other = paths(OTHER_MEDIA);
    const r = validateDerivativeReports([goodPoster(other.POSTER), goodAnalysis(p.ANALYSIS_VIDEO)], p);
    expect(r.ok).toBe(false);
  });

  it("refuses a derivative claiming a different contract version's path", () => {
    const p = paths(MEDIA, 1);
    const v2 = paths(MEDIA, 2);
    const r = validateDerivativeReports([goodPoster(v2.POSTER), goodAnalysis(v2.ANALYSIS_VIDEO)], p);
    expect(r.ok).toBe(false);
  });

  it("refuses a wrong mime, a bad hash, a zero size and an absurd size", () => {
    const p = paths();
    const bad = (patch: Record<string, unknown>) =>
      validateDerivativeReports([{ ...goodPoster(p.POSTER), ...patch }, goodAnalysis(p.ANALYSIS_VIDEO)], p).ok;
    expect(bad({ mimeType: "image/png" })).toBe(false);
    expect(bad({ sha256: "not-a-hash" })).toBe(false);
    expect(bad({ sha256: "F".repeat(64) })).toBe(false); // uppercase is not canonical
    expect(bad({ sizeBytes: 0 })).toBe(false);
    expect(bad({ sizeBytes: -1 })).toBe(false);
    expect(bad({ sizeBytes: 500 * 1024 * 1024 })).toBe(false);
    expect(bad({ width: 99999 })).toBe(false);
  });

  it("refuses duplicates, short sets and non-arrays", () => {
    const p = paths();
    expect(validateDerivativeReports([goodPoster(p.POSTER), goodPoster(p.POSTER)], p).ok).toBe(false);
    expect(validateDerivativeReports([goodPoster(p.POSTER)], p).ok).toBe(false);
    expect(validateDerivativeReports([], p).ok).toBe(false);
    expect(validateDerivativeReports(null, p).ok).toBe(false);
    expect(validateDerivativeReports("derivatives", p).ok).toBe(false);
    expect(validateDerivativeReports([null, null], p).ok).toBe(false);
  });

  it("requires a duration on the analysis video and forbids one on the poster", () => {
    const p = paths();
    expect(validateDerivativeReports(
      [goodPoster(p.POSTER), { ...goodAnalysis(p.ANALYSIS_VIDEO), durationMs: null }], p).ok).toBe(false);
    expect(validateDerivativeReports(
      [{ ...goodPoster(p.POSTER), durationMs: 100 }, goodAnalysis(p.ANALYSIS_VIDEO)], p).ok).toBe(false);
  });

  it("rejects an unknown derivative type rather than storing it", () => {
    const p = paths();
    expect(validateDerivativeReports(
      [{ ...goodPoster(p.POSTER), derivativeType: "TRANSCRIPT" }, goodAnalysis(p.ANALYSIS_VIDEO)], p).ok).toBe(false);
  });
});

describe("the callback credential", () => {
  it("accepts only a canonical lowercase sha256 hex digest", () => {
    expect(isCanonicalTokenHash("a".repeat(64))).toBe(true);
    expect(isCanonicalTokenHash("A".repeat(64))).toBe(false);
    expect(isCanonicalTokenHash("a".repeat(63))).toBe(false);
    expect(isCanonicalTokenHash("a".repeat(65))).toBe(false);
    expect(isCanonicalTokenHash("")).toBe(false);
    expect(isCanonicalTokenHash(null)).toBe(false);
    expect(isCanonicalTokenHash(undefined)).toBe(false);
    expect(isCanonicalTokenHash(12345)).toBe(false);
  });

  it("closes on expiry, and treats an absent or unparseable expiry as CLOSED", () => {
    const now = new Date("2026-08-12T12:00:00Z");
    expect(callbackWindowOpen("2026-08-12T12:00:01Z", now)).toBe(true);
    expect(callbackWindowOpen("2026-08-12T12:00:00Z", now)).toBe(false);
    expect(callbackWindowOpen("2026-08-12T11:59:59Z", now)).toBe(false);
    // Fail closed: a missing or junk expiry must never read as "still open".
    expect(callbackWindowOpen(null, now)).toBe(false);
    expect(callbackWindowOpen("", now)).toBe(false);
    expect(callbackWindowOpen("not a date", now)).toBe(false);
  });
});

describe("retry classification", () => {
  it("retries transport failures and never retries a verdict about the bytes", () => {
    expect(isRetryableError("INPUT_DOWNLOAD_FAILED")).toBe(true);
    expect(isRetryableError("OUTPUT_UPLOAD_FAILED")).toBe(true);
    expect(isRetryableError("CALLBACK_FAILED")).toBe(true);
    expect(isRetryableError("TIMEOUT")).toBe(true);
    expect(isRetryableError("DISPATCH_FAILED")).toBe(true);
    // A corrupt file fails identically forever; three attempts buy nothing.
    expect(isRetryableError("INPUT_INVALID")).toBe(false);
    expect(isRetryableError("FFPROBE_FAILED")).toBe(false);
    expect(isRetryableError("CONTRACT_MISMATCH")).toBe(false);
    expect(isRetryableError("UNKNOWN")).toBe(false);
    expect(isRetryableError(null)).toBe(false);
    expect(isRetryableError(undefined)).toBe(false);
  });

  it("backs off increasingly and stays bounded", () => {
    const d1 = nextAttemptDelaySeconds(1);
    const d2 = nextAttemptDelaySeconds(2);
    const d3 = nextAttemptDelaySeconds(3);
    expect(d1).toBeGreaterThan(0);
    expect(d2).toBeGreaterThan(d1);
    expect(d3).toBeGreaterThan(d2);
    expect(nextAttemptDelaySeconds(1000)).toBeLessThanOrEqual(15 * 60);
    // A zero or negative attempt count must not produce a zero delay.
    expect(nextAttemptDelaySeconds(0)).toBeGreaterThan(0);
    expect(nextAttemptDelaySeconds(-5)).toBeGreaterThan(0);
  });
});

describe("the contract", () => {
  it("pins one version that the worker, the job and the derivative rows all share", () => {
    expect(MEDIA_PROCESSING_CONTRACT_VERSION).toBe(1);
  });

  it("maps each derivative type to exactly one mime", () => {
    expect(DERIVATIVE_MIME.POSTER).toBe("image/webp");
    expect(DERIVATIVE_MIME.ANALYSIS_VIDEO).toBe("video/mp4");
  });
});
