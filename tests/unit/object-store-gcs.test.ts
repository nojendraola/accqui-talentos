import type { Storage } from "@google-cloud/storage";
import { describe, expect, it, vi } from "vitest";
import { GcsObjectStore } from "@/lib/storage/gcs-object-store";
import {
  ObjectStoreError,
  createDerivativeObjectRef,
  createOriginalObjectRef,
  uploadConstraintsFor,
  type DerivativeObjectRef,
  type OriginalObjectRef,
} from "@/lib/storage/object-store";

const SCOPE = "11111111-1111-4111-8111-111111111111";
const OBJECT = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-09-18T12:00:00.000Z");

const original = createOriginalObjectRef({
  dataClass: "PROPERTY_EVIDENCE",
  scopeId: SCOPE,
  objectId: OBJECT,
  format: "WEBM",
});
const derivative = createDerivativeObjectRef({
  dataClass: "PROPERTY_EVIDENCE",
  scopeId: SCOPE,
  objectId: OBJECT,
  format: "WEBP",
  variant: "poster-v1",
});
const originalConstraints = uploadConstraintsFor(original, { maxBytes: 100 * 1024 * 1024 });
const derivativeConstraints = uploadConstraintsFor(derivative, { maxBytes: 2 * 1024 * 1024 });

function harness(options?: {
  publicAccessPrevention?: string;
  uniformAccess?: boolean;
  signedUrl?: string;
}) {
  const getSignedUrl = vi.fn(async () => [
    options?.signedUrl ?? "https://storage.googleapis.com/property-private/signed-object?X-Goog-Signature=test",
  ]);
  const getMetadata = vi.fn(async () => [{
    generation: "77",
    size: "123",
    contentType: "image/webp",
  }]);
  const download = vi.fn(async () => [Buffer.from("object-bytes")]);
  const save = vi.fn(async () => undefined);
  const deleteObject = vi.fn(async () => undefined);
  const file = { getSignedUrl, getMetadata, download, save, delete: deleteObject };
  const bucketGetMetadata = vi.fn(async () => [{
    iamConfiguration: {
      publicAccessPrevention: options?.publicAccessPrevention ?? "enforced",
      uniformBucketLevelAccess: { enabled: options?.uniformAccess ?? true },
    },
  }]);
  const bucketFile = vi.fn(() => file);
  const bucket = { getMetadata: bucketGetMetadata, file: bucketFile };
  const bucketFor = vi.fn(() => bucket);
  const storage = { bucket: bucketFor } as unknown as Pick<Storage, "bucket">;
  const store = new GcsObjectStore({
    buckets: {
      RECRUITMENT: "recruitment-private",
      PROPERTY_EVIDENCE: "property-private",
      COMMUNITY_CONTENT: "community-private",
    },
  }, storage, () => NOW);

  return {
    store,
    calls: {
      getSignedUrl,
      getMetadata,
      download,
      save,
      deleteObject,
      bucketGetMetadata,
      bucketFile,
      bucketFor,
    },
  };
}

describe("GcsObjectStore signed writes", () => {
  it("mints immutable original uploads with an exact key, type, size and generation-zero precondition", async () => {
    const { store, calls } = harness();
    const auth = await store.createOriginalUploadAuthorization(original, originalConstraints, 300);

    expect(calls.bucketFor).toHaveBeenCalledWith("property-private");
    expect(calls.bucketFile).toHaveBeenCalledWith(original.key, undefined);
    expect(calls.getSignedUrl).toHaveBeenCalledWith({
      version: "v4",
      action: "write",
      expires: new Date("2026-09-18T12:05:00.000Z"),
      contentType: "video/webm",
      extensionHeaders: {
        "x-goog-content-length-range": `1,${100 * 1024 * 1024}`,
        "x-goog-if-generation-match": "0",
      },
    });
    expect(auth).toMatchObject({
      provider: "GCS",
      method: "PUT",
      objectKey: original.key,
      generationMatch: "0",
      expiresAt: "2026-09-18T12:05:00.000Z",
      headers: {
        "content-type": "video/webm",
        "x-goog-content-length-range": `1,${100 * 1024 * 1024}`,
        "x-goog-if-generation-match": "0",
      },
    });
    expect(auth).not.toHaveProperty("bucket");
    expect(auth.url.startsWith("https://")).toBe(true);
  });

  it("uses a separate exact-generation method for derivative overwrite", async () => {
    const { store, calls } = harness();
    await store.createDerivativeOverwriteAuthorization(
      derivative,
      derivativeConstraints,
      "9876543210987654321",
      120,
    );

    expect(calls.getSignedUrl).toHaveBeenCalledWith(expect.objectContaining({
      action: "write",
      extensionHeaders: expect.objectContaining({
        "x-goog-if-generation-match": "9876543210987654321",
      }),
    }));
  });

  it("creates a new derivative with generation zero but never lets zero mean overwrite", async () => {
    const { store, calls } = harness();
    const auth = await store.createDerivativeUploadAuthorization(derivative, derivativeConstraints, 120);
    expect(auth.generationMatch).toBe("0");
    expect(() => store.createDerivativeOverwriteAuthorization(
      derivative,
      derivativeConstraints,
      "0",
      120,
    )).toThrowError(expect.objectContaining({ code: "INVALID_GENERATION" }));
    expect(calls.getSignedUrl).toHaveBeenCalledTimes(1);
  });

  it("refuses cross-purpose use even when TypeScript is bypassed", async () => {
    const { store } = harness();
    expect(() => store.createOriginalUploadAuthorization(
      derivative as unknown as OriginalObjectRef,
      derivativeConstraints,
      60,
    )).toThrowError(expect.objectContaining({ code: "WRONG_PURPOSE" }));
    expect(() => store.createDerivativeOverwriteAuthorization(
      original as unknown as DerivativeObjectRef,
      originalConstraints,
      "12",
      60,
    )).toThrowError(expect.objectContaining({ code: "WRONG_PURPOSE" }));
  });
});

describe("GcsObjectStore private and object-bound access", () => {
  it("refuses to mint any capability unless the configured bucket is provably private", async () => {
    const noPap = harness({ publicAccessPrevention: "inherited" });
    await expect(noPap.store.createReadAuthorization(original, "77", 60))
      .rejects.toMatchObject({ code: "BUCKET_NOT_PRIVATE" });
    expect(noPap.calls.getSignedUrl).not.toHaveBeenCalled();

    const noUniformAccess = harness({ uniformAccess: false });
    await expect(noUniformAccess.store.createOriginalUploadAuthorization(
      original,
      originalConstraints,
      60,
    )).rejects.toMatchObject({ code: "BUCKET_NOT_PRIVATE" });
    expect(noUniformAccess.calls.getSignedUrl).not.toHaveBeenCalled();
  });

  it("binds a read URL to one canonical key and one exact generation", async () => {
    const { store, calls } = harness();
    const auth = await store.createReadAuthorization(derivative, "77", 90);

    expect(calls.bucketFile).toHaveBeenCalledWith(derivative.key, {
      generation: "77",
      preconditionOpts: { ifGenerationMatch: "77" },
    });
    expect(calls.getSignedUrl).toHaveBeenCalledWith({
      version: "v4",
      action: "read",
      expires: new Date("2026-09-18T12:01:30.000Z"),
      queryParams: { generation: "77" },
    });
    expect(auth).toMatchObject({
      method: "GET",
      objectKey: derivative.key,
      generation: "77",
    });
    expect(auth).not.toHaveProperty("publicUrl");
    expect(auth).not.toHaveProperty("bucket");
  });

  it("rejects unsafe provider URLs and malformed bucket configuration", async () => {
    const { store } = harness({ signedUrl: "http://storage.googleapis.com/public/object" });
    await expect(store.createReadAuthorization(original, "77", 60))
      .rejects.toMatchObject({ code: "INVALID_PROVIDER_RESPONSE" });

    const foreignHost = harness({ signedUrl: "https://example.com/object?X-Goog-Signature=test" });
    await expect(foreignHost.store.createReadAuthorization(original, "77", 60))
      .rejects.toMatchObject({ code: "INVALID_PROVIDER_RESPONSE" });

    const unsigned = harness({ signedUrl: "https://storage.googleapis.com/property-private/object" });
    await expect(unsigned.store.createReadAuthorization(original, "77", 60))
      .rejects.toMatchObject({ code: "INVALID_PROVIDER_RESPONSE" });

    expect(() => new GcsObjectStore({
      buckets: {
        RECRUITMENT: "gs://attacker/bucket",
        PROPERTY_EVIDENCE: "property-private",
        COMMUNITY_CONTENT: "community-private",
      },
    })).toThrowError(ObjectStoreError);

    expect(() => new GcsObjectStore({
      buckets: {
        RECRUITMENT: "shared-private",
        PROPERTY_EVIDENCE: "shared-private",
        COMMUNITY_CONTENT: "community-private",
      },
    })).toThrowError(/distinct buckets/);
  });
});

describe("GcsObjectStore service writes and reads", () => {
  it("uses generation zero for immutable originals and initial derivatives", async () => {
    const originalHarness = harness();
    await originalHarness.store.writeOriginal(
      original,
      Buffer.alloc(10),
      uploadConstraintsFor(original, { maxBytes: 10 }),
    );
    expect(originalHarness.calls.save).toHaveBeenCalledWith(Buffer.alloc(10), expect.objectContaining({
      contentType: "video/webm",
      preconditionOpts: { ifGenerationMatch: "0" },
      validation: "crc32c",
    }));

    const derivativeHarness = harness();
    await derivativeHarness.store.writeDerivative(
      derivative,
      Buffer.alloc(10),
      uploadConstraintsFor(derivative, { maxBytes: 10 }),
    );
    expect(derivativeHarness.calls.save).toHaveBeenCalledWith(Buffer.alloc(10), expect.objectContaining({
      preconditionOpts: { ifGenerationMatch: "0" },
    }));
  });

  it("overwrites derivatives only at the observed generation", async () => {
    const { store, calls } = harness();
    await store.overwriteDerivative(
      derivative,
      Buffer.alloc(10),
      uploadConstraintsFor(derivative, { maxBytes: 10 }),
      "77",
    );
    expect(calls.save).toHaveBeenCalledWith(Buffer.alloc(10), expect.objectContaining({
      preconditionOpts: { ifGenerationMatch: "77" },
    }));
  });

  it("fails before contacting GCS when bytes violate the contract", async () => {
    const { store, calls } = harness();
    await expect(store.writeOriginal(
      original,
      Buffer.alloc(11),
      uploadConstraintsFor(original, { maxBytes: 10 }),
    )).rejects.toMatchObject({ code: "INVALID_CONSTRAINTS" });
    expect(calls.bucketFor).not.toHaveBeenCalled();
  });

  it("reads and stats only through configured private buckets", async () => {
    const { store, calls } = harness();
    await expect(store.read(original, "77")).resolves.toEqual(Buffer.from("object-bytes"));
    await expect(store.stat(derivative)).resolves.toEqual({
      generation: "77",
      sizeBytes: 123,
      contentType: "image/webp",
    });
    expect(calls.download).toHaveBeenCalledWith({ validation: "crc32c" });
    expect(calls.bucketGetMetadata).toHaveBeenCalledTimes(2);
  });

  it("deletes only the exact generation previously observed", async () => {
    const { store, calls } = harness();

    await expect(store.delete(original, "77")).resolves.toBe(true);

    expect(calls.bucketFile).toHaveBeenCalledWith(original.key, {
      generation: "77",
      preconditionOpts: { ifGenerationMatch: "77" },
    });
    expect(calls.deleteObject).toHaveBeenCalledWith({ ifGenerationMatch: "77" });
  });
});
