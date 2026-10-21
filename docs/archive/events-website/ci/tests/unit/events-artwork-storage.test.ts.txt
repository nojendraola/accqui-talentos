// Event artwork in Cloud Storage, against a FAKE object store.
//
// HONEST LIMIT, stated before anything else: this exercises the contract in
// `src/lib/storage`, not Google Cloud Storage. It proves which calls are made,
// with which key, under which precondition, and what happens when the store
// refuses. It proves NOTHING about a real bucket, real IAM, real signed URLs or
// real CORS. No bucket exists and no credential is present; the hosted test is
// specified in docs/architecture/events-artwork-storage.md and has not run.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ArtworkError,
  __setArtworkObjectStoreForTests,
  artworkAdapter,
  artworkStoreAvailable,
  isArtworkObjectName,
  storeArtwork,
} from "@/lib/events/administration/artwork";
import type { ObjectStore, OriginalObjectRef, UploadConstraints } from "@/lib/storage";

const EVENT = "ec4f5108-2c36-429d-a168-b42ebf43bf61";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(64, 7)]);

function file(bytes: Buffer, type: string, name = "poster.png"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

interface Written {
  ref: OriginalObjectRef;
  bytes: Buffer;
  constraints: UploadConstraints;
}

/** Records what was asked of it. `writeOriginal` is the only method artwork
 *  uses to store, and there is deliberately no overwrite path to record. */
function fakeStore(onWrite?: () => void) {
  const writes: Written[] = [];
  const store = {
    provider: "GCS",
    async writeOriginal(
      ref: OriginalObjectRef,
      bytes: Buffer,
      constraints: UploadConstraints,
    ) {
      onWrite?.();
      writes.push({ ref, bytes, constraints });
    },
  } as unknown as ObjectStore;
  return { store, writes };
}

describe("choosing an artwork adapter", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("names the adapter exactly, with no default and no fallback", () => {
    expect(artworkAdapter({})).toBeNull();
    expect(artworkAdapter({ EVENTS_ARTWORK_STORE: "gcs" })).toBe("gcs");
    expect(artworkAdapter({ EVENTS_ARTWORK_STORE: "development" })).toBe("development");
    // No trimming, no case folding: a near-miss is not a selection.
    for (const near of [" gcs", "GCS", "gcs ", "Development", "true", ""]) {
      expect(artworkAdapter({ EVENTS_ARTWORK_STORE: near })).toBeNull();
    }
  });

  it("cannot construct the development adapter in production", () => {
    expect(artworkAdapter({ EVENTS_ARTWORK_STORE: "development", NODE_ENV: "production" }))
      .toBeNull();
    // And a production machine configured for GCS is unaffected.
    expect(artworkAdapter({ EVENTS_ARTWORK_STORE: "gcs", NODE_ENV: "production" })).toBe("gcs");
  });

  it("refuses to store anything when no adapter is chosen", async () => {
    vi.stubEnv("EVENTS_ARTWORK_STORE", "");
    await expect(storeArtwork(EVENT, file(PNG, "image/png"))).rejects.toThrow(ArtworkError);
    expect(artworkStoreAvailable()).toBe(false);
  });
});

describe("storing artwork in the object store", () => {
  beforeEach(() => vi.stubEnv("EVENTS_ARTWORK_STORE", "gcs"));
  afterEach(() => {
    __setArtworkObjectStoreForTests(null);
    vi.unstubAllEnvs();
  });

  it("writes an original under a server-chosen key and returns it", async () => {
    const { store, writes } = fakeStore();
    __setArtworkObjectStoreForTests(() => store);

    const name = await storeArtwork(EVENT, file(PNG, "image/png"));

    expect(writes).toHaveLength(1);
    // The key is built from the data class and the event id; the browser never
    // supplies any part of it.
    expect(name).toMatch(
      new RegExp(`^v1/events-artwork/${EVENT}/[0-9a-f-]{36}/original\\.png$`),
    );
    expect(writes[0]?.ref.key).toBe(name);
    expect(writes[0]?.ref.dataClass).toBe("EVENTS_ARTWORK");
    expect(writes[0]?.ref.scopeId).toBe(EVENT);
    expect(writes[0]?.constraints.contentType).toBe("image/png");
    expect(isArtworkObjectName(name)).toBe(true);
  });

  it("never reuses an object id, so a write can only ever create", async () => {
    const { store, writes } = fakeStore();
    __setArtworkObjectStoreForTests(() => store);

    const first = await storeArtwork(EVENT, file(PNG, "image/png"));
    const second = await storeArtwork(EVENT, file(PNG, "image/png"));

    // Identical bytes, different object. Replacement is a NEW object plus a
    // pointer move; nothing overwrites what the event is currently showing.
    expect(second).not.toBe(first);
    expect(writes[0]?.ref.objectId).not.toBe(writes[1]?.ref.objectId);
  });

  it("a failed upload leaves the caller nothing to record", async () => {
    const { store, writes } = fakeStore(() => {
      throw new Error("bucket unavailable");
    });
    __setArtworkObjectStoreForTests(() => store);

    // It throws rather than returning a name, so the event's artwork_object is
    // never updated and the existing artwork keeps being displayed.
    await expect(storeArtwork(EVENT, file(PNG, "image/png"))).rejects.toThrow();
    expect(writes).toHaveLength(0);
  });

  it("refuses a file whose bytes do not match what it claims to be", async () => {
    const { store, writes } = fakeStore();
    __setArtworkObjectStoreForTests(() => store);

    const notReallyPng = Buffer.from("<?php echo 1; ?>");
    await expect(storeArtwork(EVENT, file(notReallyPng, "image/png")))
      .rejects.toThrow(/PNG, JPEG or WebP/);
    // And nothing reached the store.
    expect(writes).toHaveLength(0);
  });

  it("refuses an unsupported type, an empty file and one that is too large", async () => {
    const { store, writes } = fakeStore();
    __setArtworkObjectStoreForTests(() => store);

    await expect(storeArtwork(EVENT, file(PNG, "image/gif"))).rejects.toThrow(ArtworkError);
    await expect(storeArtwork(EVENT, file(Buffer.alloc(0), "image/png")))
      .rejects.toThrow(/empty/);
    const huge = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      Buffer.alloc(5 * 1024 * 1024 + 1, 0),
    ]);
    await expect(storeArtwork(EVENT, file(huge, "image/png"))).rejects.toThrow(/MB or smaller/);
    expect(writes).toHaveLength(0);
  });

  it("refuses to attach artwork to anything that is not an event id", async () => {
    const { store, writes } = fakeStore();
    __setArtworkObjectStoreForTests(() => store);

    for (const bad of ["", "../../etc/passwd", "not-a-uuid", `${EVENT}/../${EVENT}`]) {
      await expect(storeArtwork(bad, file(PNG, "image/png"))).rejects.toThrow(ArtworkError);
    }
    expect(writes).toHaveLength(0);
  });
});

describe("which object names are readable", () => {
  it("accepts the canonical key and the development name, and nothing else", () => {
    expect(isArtworkObjectName(
      `v1/events-artwork/${EVENT}/${EVENT}/original.png`,
    )).toBe(true);
    expect(isArtworkObjectName(`events/${EVENT}/${"a".repeat(64)}.png`)).toBe(true);

    for (const hostile of [
      "v1/events-artwork/../../property-evidence/x/original.png",
      `v1/property-evidence/${EVENT}/${EVENT}/original.png`,
      `v1/events-artwork/${EVENT}/${EVENT}/original.svg`,
      `v1/events-artwork/${EVENT}/${EVENT}/derivatives/thumb.png`,
      "/etc/passwd",
      "",
    ]) {
      expect(isArtworkObjectName(hostile)).toBe(false);
    }
  });
});
