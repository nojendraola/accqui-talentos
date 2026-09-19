import { describe, expect, it, vi } from "vitest";
import {
  DualReadEvidenceStorage,
  GcsEvidenceStorage,
  createEvidenceStorage,
  propertyEvidenceRef,
  type EvidenceObjectStorage,
  type EvidenceParityEvent,
} from "@/lib/property/evidence-storage";
import type { ObjectStore } from "@/lib/storage/object-store";

const PROPERTY = "11111111-1111-4111-8111-111111111111";
const INSPECTION = "22222222-2222-4222-8222-222222222222";
const MEDIA = "33333333-3333-4333-8333-333333333333";
const ORIGINAL = `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/original.webm`;
const POSTER = `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/poster-v1.webp`;

function evidenceStore(
  provider: "SUPABASE" | "GCS",
  overrides: Partial<EvidenceObjectStorage> = {},
): EvidenceObjectStorage {
  return {
    provider,
    createUploadAuthorization: vi.fn(async () => null),
    createDerivativeUploadAuthorization: vi.fn(async () => null),
    statObject: vi.fn(async () => null),
    readObject: vi.fn(async () => null),
    createReadAuthorization: vi.fn(async () => null),
    createDerivativeReadAuthorization: vi.fn(async () => null),
    deleteObject: vi.fn(async () => false),
    writeDerivative: vi.fn(async () => false),
    ...overrides,
  };
}

function objectStore(overrides: Partial<ObjectStore> = {}) {
  const store = {
    provider: "GCS" as const,
    createOriginalUploadAuthorization: vi.fn(async (ref) => ({
      provider: "GCS" as const,
      method: "PUT" as const,
      url: "https://storage.googleapis.com/private/signed?X-Goog-Signature=test",
      objectKey: ref.key,
      expiresAt: "2026-09-18T12:05:00.000Z",
      generationMatch: "0",
      headers: {
        "content-type": "video/webm" as const,
        "x-goog-content-length-range": "1,104857600",
        "x-goog-if-generation-match": "0",
      },
      constraints: { contentType: "video/webm" as const, minBytes: 1, maxBytes: 104857600 },
    })),
    createDerivativeUploadAuthorization: vi.fn(),
    createDerivativeOverwriteAuthorization: vi.fn(),
    createReadAuthorization: vi.fn(async () => ({
      provider: "GCS" as const,
      method: "GET" as const,
      url: "https://storage.googleapis.com/private/read?X-Goog-Signature=test",
      objectKey: "canonical",
      generation: "77",
      expiresAt: "2026-09-18T12:01:00.000Z",
    })),
    stat: vi.fn(async () => ({ generation: "77", sizeBytes: 12, contentType: "video/webm" })),
    read: vi.fn(async () => Buffer.from("stored bytes")),
    writeOriginal: vi.fn(),
    writeDerivative: vi.fn(),
    overwriteDerivative: vi.fn(),
    delete: vi.fn(async () => true),
    ...overrides,
  } as unknown as ObjectStore;
  return store;
}

describe("property evidence object references", () => {
  it("translates only server-generated property paths into canonical refs", () => {
    expect(propertyEvidenceRef(ORIGINAL)).toMatchObject({
      dataClass: "PROPERTY_EVIDENCE",
      scopeId: PROPERTY,
      objectId: MEDIA,
      purpose: "ORIGINAL",
      format: "WEBM",
      key: `v1/property-evidence/${PROPERTY}/${MEDIA}/original.webm`,
    });
    expect(propertyEvidenceRef(POSTER)).toMatchObject({
      purpose: "DERIVATIVE",
      format: "WEBP",
      variant: "poster-v1",
    });
  });

  it("rejects traversal, uppercase identifiers and unknown leaves", () => {
    for (const path of [
      `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/../secret`,
      `properties/A1111111-1111-4111-8111-111111111111/inspections/${INSPECTION}/media/${MEDIA}/original.webm`,
      `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/original.svg`,
      `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/poster-v0.webp`,
      `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/poster-v1.mp4`,
      `properties/${PROPERTY}/inspections/${INSPECTION}/media/${MEDIA}/analysis-v1.webp`,
    ]) {
      expect(() => propertyEvidenceRef(path)).toThrowError(/path is invalid/);
    }
  });
});

describe("property evidence provider selection", () => {
  it("defaults to Supabase without touching GCS", () => {
    const supabase = evidenceStore("SUPABASE");
    const gcs = evidenceStore("GCS");
    expect(createEvidenceStorage({ env: {}, supabase, gcs })).toBe(supabase);
  });

  it("keeps Supabase authoritative in dual-read mode", async () => {
    const events: EvidenceParityEvent[] = [];
    const supabase = evidenceStore("SUPABASE", {
      readObject: vi.fn(async () => Buffer.from("authoritative")),
    });
    const gcs = evidenceStore("GCS", {
      readObject: vi.fn(async () => Buffer.from("different")),
    });
    const selected = createEvidenceStorage({
      env: { ACCQUI_OBJECT_STORE_MODE: "dual-read" },
      supabase,
      gcs,
      parityLogger: (event) => events.push(event),
    });

    await expect(selected.readObject(ORIGINAL)).resolves.toEqual(Buffer.from("authoritative"));
    expect(selected.provider).toBe("SUPABASE");
    expect(events).toEqual([{
      domain: "PROPERTY_EVIDENCE",
      operation: "READ",
      status: "MISMATCH",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "GCS",
    }]);
    expect(JSON.stringify(events)).not.toContain(PROPERTY);
    expect(JSON.stringify(events)).not.toContain(MEDIA);
    expect(JSON.stringify(events)).not.toContain("properties/");
  });

  it("does not turn a shadow failure into a fallback or user-visible failure", async () => {
    const events: EvidenceParityEvent[] = [];
    const supabase = evidenceStore("SUPABASE", {
      statObject: vi.fn(async () => ({ sizeBytes: 12, declaredContentType: "video/webm" })),
    });
    const gcs = evidenceStore("GCS", {
      statObject: vi.fn(async () => { throw new Error(`sensitive ${ORIGINAL}`); }),
    });
    const dual = new DualReadEvidenceStorage(supabase, gcs, (event) => events.push(event));

    await expect(dual.statObject(ORIGINAL)).resolves.toEqual({
      sizeBytes: 12,
      declaredContentType: "video/webm",
    });
    expect(events[0]?.status).toBe("SHADOW_UNAVAILABLE");
    expect(JSON.stringify(events)).not.toContain(ORIGINAL);
  });

  it("mirrors server derivative writes but returns the Supabase result", async () => {
    const events: EvidenceParityEvent[] = [];
    const supabase = evidenceStore("SUPABASE", {
      writeDerivative: vi.fn(async () => true),
    });
    const gcs = evidenceStore("GCS", {
      writeDerivative: vi.fn(async () => false),
    });
    const dual = new DualReadEvidenceStorage(supabase, gcs, (event) => events.push(event));

    await expect(dual.writeDerivative(POSTER, Buffer.from("poster"), "image/webp"))
      .resolves.toBe(true);
    expect(events[0]?.status).toBe("SHADOW_WRITE_FAILED");
  });
});

describe("GCS property evidence adapter", () => {
  it("uses canonical refs and exact observed generations for reads and deletes", async () => {
    const store = objectStore();
    const adapter = new GcsEvidenceStorage(store, "property-private");

    await expect(adapter.readObject(ORIGINAL)).resolves.toEqual(Buffer.from("stored bytes"));
    await expect(adapter.deleteObject(ORIGINAL)).resolves.toBe(true);

    const ref = propertyEvidenceRef(ORIGINAL);
    expect(store.read).toHaveBeenCalledWith(ref, "77");
    expect(store.delete).toHaveBeenCalledWith(ref, "77");
  });

  it("shortens legacy read TTL requests to the contract maximum", async () => {
    const store = objectStore();
    const adapter = new GcsEvidenceStorage(store, "property-private");

    await expect(adapter.createReadAuthorization(ORIGINAL, 25 * 60))
      .resolves.toContain("X-Goog-Signature");
    expect(store.createReadAuthorization).toHaveBeenCalledWith(
      propertyEvidenceRef(ORIGINAL),
      "77",
      15 * 60,
    );
  });

  it("mints an immutable, bounded original upload through the new contract", async () => {
    const store = objectStore();
    const adapter = new GcsEvidenceStorage(store, "property-private");

    await expect(adapter.createUploadAuthorization(ORIGINAL)).resolves.toMatchObject({
      provider: "GCS",
      bucket: "property-private",
      path: ORIGINAL,
      token: "",
      signedUrl: expect.stringContaining("X-Goog-Signature"),
    });
    expect(store.createOriginalUploadAuthorization).toHaveBeenCalledWith(
      propertyEvidenceRef(ORIGINAL),
      { contentType: "video/webm", minBytes: 1, maxBytes: 100 * 1024 * 1024 },
      300,
    );
  });

  it("fails closed before the provider for malformed paths and MIME substitution", async () => {
    const store = objectStore();
    const adapter = new GcsEvidenceStorage(store, "property-private");

    await expect(adapter.readObject("../../secret")).resolves.toBeNull();
    await expect(adapter.writeDerivative(POSTER, Buffer.from("poster"), "image/jpeg"))
      .resolves.toBe(false);
    expect(store.read).not.toHaveBeenCalled();
    expect(store.writeDerivative).not.toHaveBeenCalled();
    expect(store.overwriteDerivative).not.toHaveBeenCalled();
  });
});
