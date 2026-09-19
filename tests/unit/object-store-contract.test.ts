import { describe, expect, it } from "vitest";
import {
  MAX_OBJECT_BYTES,
  MAX_SIGNED_URL_TTL_SECONDS,
  ObjectStoreError,
  assertGeneration,
  assertObjectRef,
  assertSignedUrlTtl,
  assertUploadConstraints,
  createDerivativeObjectRef,
  createOriginalObjectRef,
  uploadConstraintsFor,
  type OriginalObjectRef,
} from "@/lib/storage/object-store";

const SCOPE = "11111111-1111-4111-8111-111111111111";
const OBJECT = "22222222-2222-4222-8222-222222222222";

describe("ObjectStore object references", () => {
  it("builds immutable, server-chosen keys without accepting a bucket", () => {
    const ref = createOriginalObjectRef({
      dataClass: "PROPERTY_EVIDENCE",
      scopeId: SCOPE,
      objectId: OBJECT,
      format: "WEBM",
    });

    expect(ref).toEqual({
      dataClass: "PROPERTY_EVIDENCE",
      scopeId: SCOPE,
      objectId: OBJECT,
      format: "WEBM",
      purpose: "ORIGINAL",
      key: `v1/property-evidence/${SCOPE}/${OBJECT}/original.webm`,
    });
    expect(Object.isFrozen(ref)).toBe(true);
    expect("bucket" in ref).toBe(false);
  });

  it("keeps derivatives at a separate canonical key", () => {
    const ref = createDerivativeObjectRef({
      dataClass: "PROPERTY_EVIDENCE",
      scopeId: SCOPE,
      objectId: OBJECT,
      format: "WEBP",
      variant: "poster-v1",
    });

    expect(ref.key).toBe(
      `v1/property-evidence/${SCOPE}/${OBJECT}/derivatives/poster-v1.webp`,
    );
    expect(ref.purpose).toBe("DERIVATIVE");
  });

  it("makes traversal and raw path injection unrepresentable", () => {
    for (const scopeId of [
      "../..",
      `${SCOPE}/other`,
      `%2e%2e/${SCOPE}`,
      "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    ]) {
      expect(() => createOriginalObjectRef({
        dataClass: "PROPERTY_EVIDENCE",
        scopeId,
        objectId: OBJECT,
        format: "JPEG",
      })).toThrowError(ObjectStoreError);
    }

    for (const variant of ["../original", "poster/v1", ".hidden", "original", "POSTER", ""] ) {
      expect(() => createDerivativeObjectRef({
        dataClass: "PROPERTY_EVIDENCE",
        scopeId: SCOPE,
        objectId: OBJECT,
        format: "WEBP",
        variant,
      })).toThrowError(ObjectStoreError);
    }
  });

  it("rejects forged keys, extra bucket fields and purpose/key mismatches", () => {
    const original = createOriginalObjectRef({
      dataClass: "RECRUITMENT",
      scopeId: SCOPE,
      objectId: OBJECT,
      format: "PDF",
    });

    const forgedPath = { ...original, key: "../../secrets" };
    const forgedBucket = { ...original, bucket: "attacker-controlled" };
    const forgedPurpose = {
      ...original,
      purpose: "DERIVATIVE",
      variant: "preview",
    };

    expect(() => assertObjectRef(forgedPath)).toThrowError(/canonical/);
    expect(() => assertObjectRef(forgedBucket)).toThrowError(/unexpected fields/);
    expect(() => assertObjectRef(forgedPurpose)).toThrowError(/canonical/);
  });
});

describe("ObjectStore upload constraints", () => {
  const ref = createOriginalObjectRef({
    dataClass: "RECRUITMENT",
    scopeId: SCOPE,
    objectId: OBJECT,
    format: "PDF",
  });

  it("binds the MIME type to the server-selected format and bounds bytes", () => {
    expect(uploadConstraintsFor(ref, { maxBytes: 5 * 1024 * 1024 })).toEqual({
      contentType: "application/pdf",
      minBytes: 1,
      maxBytes: 5 * 1024 * 1024,
    });
  });

  it("rejects MIME substitution and unsafe byte ranges", () => {
    expect(() => assertUploadConstraints(ref, {
      contentType: "image/jpeg",
      minBytes: 1,
      maxBytes: 100,
    })).toThrowError(/content type/);

    for (const sizes of [
      { minBytes: 0, maxBytes: 100 },
      { minBytes: 101, maxBytes: 100 },
      { minBytes: 1.5, maxBytes: 100 },
      { minBytes: 1, maxBytes: MAX_OBJECT_BYTES + 1 },
    ]) {
      expect(() => assertUploadConstraints(ref, {
        contentType: "application/pdf",
        ...sizes,
      })).toThrowError(/byte range/);
    }
  });
});

describe("ObjectStore generations and capability lifetime", () => {
  it("requires exact positive generations for reads and overwrites", () => {
    for (const generation of ["1", "9876543210987654321", "42"]) {
      expect(() => assertGeneration(generation)).not.toThrow();
    }
    for (const generation of ["0", "-1", "1.5", "01", "", 1, null, undefined]) {
      expect(() => assertGeneration(generation)).toThrowError(/positive object generation/);
    }
  });

  it("allows only short-lived capabilities", () => {
    expect(() => assertSignedUrlTtl(1)).not.toThrow();
    expect(() => assertSignedUrlTtl(MAX_SIGNED_URL_TTL_SECONDS)).not.toThrow();
    for (const ttl of [0, -1, 1.5, MAX_SIGNED_URL_TTL_SECONDS + 1, "60", null]) {
      expect(() => assertSignedUrlTtl(ttl)).toThrowError(/between 1 and 900/);
    }
  });

  it("does not let a structural cast bypass runtime validation", () => {
    const forged = {
      dataClass: "PROPERTY_EVIDENCE",
      scopeId: SCOPE,
      objectId: OBJECT,
      format: "WEBM",
      purpose: "ORIGINAL",
      key: `v1/property-evidence/${SCOPE}/${OBJECT}/derivatives/analysis.webm`,
    } as OriginalObjectRef;
    expect(() => assertObjectRef(forged)).toThrowError(/canonical/);
  });
});
