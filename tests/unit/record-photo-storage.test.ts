import { describe, expect, it, vi } from "vitest";
import type { ObjectStore, OriginalObjectRef } from "@/lib/storage";
import {
  GcsRecordPhotoShadowStore,
  RecordPhotoStorageError,
  RecordPhotoStorageService,
  createMoveInPhotoObject,
  createReviewPhotoObject,
  moveInPhotoObjectFromUploadedPath,
  recordPhotoShadowRef,
  resolveRecordPhotoStorageMode,
  validateStoredPhotoBytes,
  type RecordPhotoAuthoritativeStore,
  type RecordPhotoObjectMetadata,
  type RecordPhotoShadowStore,
  type RecordPhotoStorageParityEvent,
} from "@/lib/record/storage";

const USER = "11111111-1111-4111-8111-111111111111";
const RECORD = "22222222-2222-4222-8222-222222222222";
const ROOM = "33333333-3333-4333-8333-333333333333";
const PHOTO = "44444444-4444-4444-8444-444444444444";
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

function authoritative(
  overrides: Partial<RecordPhotoAuthoritativeStore> = {},
): RecordPhotoAuthoritativeStore {
  return {
    provider: "SUPABASE",
    async createUploadAuthorization(object) {
      return { provider: "SUPABASE", path: object.path, token: "opaque-token" };
    },
    async statObject(): Promise<RecordPhotoObjectMetadata | null> {
      return { sizeBytes: JPEG.length, contentType: "image/jpeg" };
    },
    async readObject() {
      return JPEG;
    },
    async deleteObject() {
      return true;
    },
    ...overrides,
  };
}

describe("renter photo object contract", () => {
  it("generates and revalidates a server-owned move-in path", () => {
    const object = createMoveInPhotoObject({
      userId: USER,
      recordId: RECORD,
      roomId: ROOM,
      contentType: "image/jpeg",
      sizeBytes: JPEG.length,
    }, { randomId: () => PHOTO });
    expect(object).toEqual({
      kind: "MOVE_IN",
      bucket: "move-in-photos",
      path: `${USER}/${RECORD}/${ROOM}/${PHOTO}.jpg`,
      contentType: "image/jpeg",
      sizeBytes: JPEG.length,
    });
    expect(moveInPhotoObjectFromUploadedPath({
      userId: USER,
      recordId: RECORD,
      roomId: ROOM,
      path: object.path,
      contentType: object.contentType,
      sizeBytes: object.sizeBytes,
    })).toEqual(object);
  });

  it("rejects traversal, MIME substitution, oversize and forged image bytes", () => {
    expect(() => moveInPhotoObjectFromUploadedPath({
      userId: USER,
      recordId: RECORD,
      roomId: ROOM,
      path: `${USER}/${RECORD}/${ROOM}/../${PHOTO}.jpg`,
      contentType: "image/jpeg",
      sizeBytes: JPEG.length,
    })).toThrowError(expect.objectContaining({ code: "INVALID_OBJECT_PATH" }));
    expect(() => createReviewPhotoObject({
      draftId: "draft-1234",
      photoId: PHOTO,
      contentType: "text/html",
      sizeBytes: 10,
    })).toThrowError(expect.objectContaining({ code: "INVALID_UPLOAD" }));
    expect(() => createMoveInPhotoObject({
      userId: USER,
      recordId: RECORD,
      roomId: ROOM,
      contentType: "image/jpeg",
      sizeBytes: 15 * 1024 * 1024 + 1,
    })).toThrowError(expect.objectContaining({ code: "INVALID_UPLOAD" }));
    expect(() => validateStoredPhotoBytes(Buffer.from("not-a-jpeg"), "image/jpeg", 10))
      .toThrowError(expect.objectContaining({ code: "INVALID_PROVIDER_RESPONSE" }));
  });

  it("maps move-in and review photos to separate provider-neutral data classes", () => {
    expect(recordPhotoShadowRef({
      kind: "MOVE_IN",
      scopeId: RECORD,
      photoId: PHOTO,
      contentType: "image/jpeg",
    })).toMatchObject({ dataClass: "PROPERTY_EVIDENCE", purpose: "ORIGINAL" });
    expect(recordPhotoShadowRef({
      kind: "REVIEW",
      scopeId: PHOTO,
      photoId: PHOTO,
      contentType: "image/png",
    })).toMatchObject({ dataClass: "COMMUNITY_CONTENT", purpose: "ORIGINAL" });
    expect(recordPhotoShadowRef({
      kind: "MOVE_IN",
      scopeId: RECORD,
      photoId: PHOTO,
      contentType: "image/heic",
    })).toBeNull();
  });
});

describe("renter photo storage selection", () => {
  it("defaults to Supabase", () => {
    expect(resolveRecordPhotoStorageMode({})).toBe("supabase");
  });

  it.each([
    {
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET: "accqui-platform-staging-property-351995872901",
      ACCQUI_GCS_COMMUNITY_CONTENT_BUCKET: "accqui-platform-staging-community-351995872901",
      ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    },
    {
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_RECORD_PHOTO_PRODUCTION_GCS_SHADOW_APPROVED: "true",
      ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET: "accqui-platform-production-property-351995872901",
      ACCQUI_GCS_COMMUNITY_CONTENT_BUCKET: "accqui-platform-production-community-351995872901",
      ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    },
  ])("allows only exact shadow targets", (runtime) => {
    expect(resolveRecordPhotoStorageMode({
      ACCQUI_RECORD_PHOTO_STORAGE_MODE: "shadow",
      ACCQUI_RECORD_PHOTO_GCS_SHADOW_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
      ...runtime,
    })).toBe("shadow");
  });

  it.each([
    { ACCQUI_RECORD_PHOTO_STORAGE_MODE: "gcs" },
    { ACCQUI_RECORD_PHOTO_STORAGE_MODE: "shadow" },
    {
      ACCQUI_RECORD_PHOTO_STORAGE_MODE: "shadow",
      ACCQUI_RECORD_PHOTO_GCS_SHADOW_ENABLED: "true",
      ACCQUI_RECORD_PHOTO_GCS_WRITES_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    },
    {
      ACCQUI_RECORD_PHOTO_STORAGE_MODE: "shadow",
      ACCQUI_RECORD_PHOTO_GCS_SHADOW_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_RECORD_PHOTO_PRODUCTION_GCS_SHADOW_APPROVED: "true",
      ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET: "attacker-controlled",
      ACCQUI_GCS_COMMUNITY_CONTENT_BUCKET: "accqui-platform-production-community-351995872901",
      ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    },
  ])("refuses authority switches and incomplete gates", (environment) => {
    expect(() => resolveRecordPhotoStorageMode(environment)).toThrowError(
      expect.objectContaining({ code: "SHADOW_CONFIGURATION_INVALID" }),
    );
  });
});

describe("Supabase-authoritative shadow observation", () => {
  const object = createReviewPhotoObject({
    draftId: "draft-1234",
    photoId: PHOTO,
    contentType: "image/jpeg",
    sizeBytes: JPEG.length,
  });
  const ref = recordPhotoShadowRef({
    kind: "REVIEW",
    scopeId: PHOTO,
    photoId: PHOTO,
    contentType: "image/jpeg",
  })!;

  it("mints and deletes only through Supabase", async () => {
    const mint = vi.fn(async () => ({
      provider: "SUPABASE" as const,
      path: object.path,
      token: "opaque-token",
    }));
    const remove = vi.fn(async () => true);
    const shadow: RecordPhotoShadowStore = {
      provider: "GCS",
      statObject: vi.fn(async () => null),
      readObject: vi.fn(async () => null),
    };
    const service = new RecordPhotoStorageService(
      authoritative({ createUploadAuthorization: mint, deleteObject: remove }),
      shadow,
    );

    await service.createUploadAuthorization(object);
    await service.deleteObject(object);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect("createUploadAuthorization" in shadow).toBe(false);
    expect("deleteObject" in shadow).toBe(false);
  });

  it("verifies authoritative metadata and image bytes before accepting", async () => {
    const service = new RecordPhotoStorageService(authoritative(), null);
    await expect(service.verifyUploadedObject(object)).resolves.toEqual(JPEG);

    const bad = new RecordPhotoStorageService(authoritative({
      readObject: vi.fn(async () => Buffer.from("bad")),
    }), null);
    await expect(bad.verifyUploadedObject(object)).rejects.toMatchObject({
      code: "INVALID_PROVIDER_RESPONSE",
    });
  });

  it("emits identifier-free parity statuses", async () => {
    const events: RecordPhotoStorageParityEvent[] = [];
    const shadow: RecordPhotoShadowStore = {
      provider: "GCS",
      statObject: vi.fn(async () => {
        throw new Error(`${PHOTO} https://signed.example.test secret-token`);
      }),
      readObject: vi.fn(async () => null),
    };
    const service = new RecordPhotoStorageService(
      authoritative(),
      shadow,
      (event) => events.push(event),
    );
    await service.observeShadow(object, ref);
    expect(events).toEqual([{
      domain: "RENTER_PHOTO",
      operation: "STAT",
      status: "SHADOW_UNAVAILABLE",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "GCS",
    }]);
    expect(JSON.stringify(events)).not.toContain(PHOTO);
    expect(JSON.stringify(events)).not.toContain("signed.example.test");
    expect(JSON.stringify(events)).not.toContain("secret-token");
  });
});

describe("GCS record photo shadow", () => {
  it("exposes reads only and binds reads to the observed generation", async () => {
    const stat = vi.fn(async () => ({
      generation: "7",
      sizeBytes: JPEG.length,
      contentType: "image/jpeg",
    }));
    const read = vi.fn(async (_ref: OriginalObjectRef, generation: string) => {
      expect(generation).toBe("7");
      return JPEG;
    });
    const store = { provider: "GCS", stat, read } as unknown as ObjectStore;
    const shadow = new GcsRecordPhotoShadowStore(store);
    const ref = recordPhotoShadowRef({
      kind: "MOVE_IN",
      scopeId: RECORD,
      photoId: PHOTO,
      contentType: "image/jpeg",
    })!;

    await expect(shadow.statObject(ref)).resolves.toEqual({
      sizeBytes: JPEG.length,
      contentType: "image/jpeg",
    });
    await expect(shadow.readObject(ref)).resolves.toEqual(JPEG);
    expect("writeOriginal" in shadow).toBe(false);
    expect("delete" in shadow).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("rejects a non-GCS provider", () => {
    expect(() => new GcsRecordPhotoShadowStore({
      provider: "SUPABASE",
    } as unknown as ObjectStore)).toThrowError(RecordPhotoStorageError);
  });
});
