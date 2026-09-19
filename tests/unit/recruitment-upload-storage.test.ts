import type { Storage } from "@google-cloud/storage";
import { describe, expect, it, vi } from "vitest";
import {
  GcsRecruitmentShadowStore,
  RecruitmentStorageError,
  RecruitmentUploadStorageService,
  createRecruitmentObject,
  createRecruitmentUploadStorage,
  recruitmentObjectFromUploadedPath,
  resolveRecruitmentStorageMode,
  type RecruitmentObjectMetadata,
  type RecruitmentStorageParityEvent,
  type RecruitmentUploadAuthorization,
  type RecruitmentUploadStore,
} from "@/lib/recruitment/storage";

const APPLICANT = "11111111-1111-4111-8111-111111111111";
const OBJECT = "22222222-2222-4222-8222-222222222222";

function store(
  provider: "SUPABASE" | "GCS",
  overrides: Partial<RecruitmentUploadStore> = {},
): RecruitmentUploadStore {
  return {
    provider,
    async createUploadAuthorization(object): Promise<RecruitmentUploadAuthorization> {
      if (provider !== "SUPABASE") {
        throw new RecruitmentStorageError("WRITE_REFUSED", "refused");
      }
      return {
        provider: "SUPABASE",
        path: object.path,
        token: "opaque-token",
      };
    },
    async writeOriginal() {
      if (provider !== "SUPABASE") {
        throw new RecruitmentStorageError("WRITE_REFUSED", "refused");
      }
    },
    async statObject(): Promise<RecruitmentObjectMetadata | null> {
      return null;
    },
    ...overrides,
  };
}

describe("recruitment object contract", () => {
  it("derives the bucket, MIME and immutable server-owned path", () => {
    expect(createRecruitmentObject(
      {
        applicantId: APPLICANT,
        kind: "video",
        contentType: "video/webm;codecs=vp9,opus",
        sizeBytes: 42,
      },
      { now: () => 1_789_700_000_000, randomId: () => OBJECT },
    )).toEqual({
      applicantId: APPLICANT,
      kind: "video",
      contentType: "video/webm",
      sizeBytes: 42,
      bucket: "video-submissions",
      path: `${APPLICANT}/video-1789700000000-${OBJECT}.webm`,
    });
  });

  it("accepts the current 200 MB video contract without weakening size checks", () => {
    expect(() => createRecruitmentObject({
      applicantId: APPLICANT,
      kind: "video",
      contentType: "video/mp4",
      sizeBytes: 200 * 1024 * 1024,
    })).not.toThrow();
    expect(() => createRecruitmentObject({
      applicantId: APPLICANT,
      kind: "video",
      contentType: "video/mp4",
      sizeBytes: 200 * 1024 * 1024 + 1,
    })).toThrowError(expect.objectContaining({ code: "INVALID_UPLOAD" }));
  });

  it("rejects MIME substitution, traversal and cross-applicant paths", () => {
    expect(() => createRecruitmentObject({
      applicantId: APPLICANT,
      kind: "cv",
      contentType: "text/html",
      sizeBytes: 10,
    })).toThrowError(expect.objectContaining({ code: "INVALID_UPLOAD" }));

    for (const path of [
      `${APPLICANT}/../secret.pdf`,
      `33333333-3333-4333-8333-333333333333/cv-1789700000000-${OBJECT}.pdf`,
      `${APPLICANT}/cv-1789700000000-${OBJECT}.docx`,
    ]) {
      expect(() => recruitmentObjectFromUploadedPath({
        applicantId: APPLICANT,
        kind: "cv",
        contentType: "application/pdf",
        sizeBytes: 10,
        path,
      })).toThrowError(expect.objectContaining({ code: "INVALID_OBJECT_PATH" }));
    }
  });
});

describe("recruitment storage selection", () => {
  it("defaults to Supabase and never constructs the GCS shadow", () => {
    const supabase = store("SUPABASE");
    const gcs = store("GCS");
    const service = createRecruitmentUploadStorage({ env: {}, supabase, gcs });
    expect(service).toBeInstanceOf(RecruitmentUploadStorageService);
    expect(resolveRecruitmentStorageMode({})).toBe("supabase");
  });

  it.each([
    {
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_GCS_RECRUITMENT_BUCKET:
        "accqui-platform-staging-recruitment-351995872901",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    },
    {
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_RECRUITMENT_PRODUCTION_GCS_SHADOW_APPROVED: "true",
      ACCQUI_GCS_RECRUITMENT_BUCKET:
        "accqui-platform-production-recruitment-351995872901",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    },
  ])("permits shadow reads only at an exact runtime target", (runtime) => {
    expect(resolveRecruitmentStorageMode({
      ACCQUI_RECRUITMENT_STORAGE_MODE: "shadow",
      ACCQUI_RECRUITMENT_GCS_SHADOW_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
      ...runtime,
    })).toBe("shadow");
  });

  it.each([
    { ACCQUI_RECRUITMENT_STORAGE_MODE: "gcs" },
    { ACCQUI_RECRUITMENT_STORAGE_MODE: "shadow" },
    {
      ACCQUI_RECRUITMENT_STORAGE_MODE: "shadow",
      ACCQUI_RECRUITMENT_GCS_SHADOW_ENABLED: "true",
      ACCQUI_RECRUITMENT_GCS_WRITES_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_GCS_RECRUITMENT_BUCKET:
        "accqui-platform-staging-recruitment-351995872901",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam",
    },
    {
      ACCQUI_RECRUITMENT_STORAGE_MODE: "shadow",
      ACCQUI_RECRUITMENT_GCS_SHADOW_ENABLED: "true",
      GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_RECRUITMENT_PRODUCTION_GCS_SHADOW_APPROVED: "true",
      ACCQUI_GCS_RECRUITMENT_BUCKET: "attacker-controlled",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    },
  ])("refuses authority switches or incomplete GCS gates", (environment) => {
    expect(() => resolveRecruitmentStorageMode(environment)).toThrowError(
      expect.objectContaining({ code: "SHADOW_CONFIGURATION_INVALID" }),
    );
  });
});

describe("Supabase-authoritative shadow observation", () => {
  it("mints and writes only through Supabase", async () => {
    const create = vi.fn(async (object) => ({
      provider: "SUPABASE" as const,
      path: object.path,
      token: "opaque-token",
    }));
    const write = vi.fn(async () => undefined);
    const gcsWrite = vi.fn(async () => {
      throw new Error("must not run");
    });
    const service = new RecruitmentUploadStorageService(
      store("SUPABASE", {
        createUploadAuthorization: create,
        writeOriginal: write,
        statObject: vi.fn(async () => ({ sizeBytes: 4, contentType: "audio/webm" })),
      }),
      store("GCS", {
        writeOriginal: gcsWrite,
        statObject: vi.fn(async () => ({ sizeBytes: 4, contentType: "audio/webm" })),
      }),
      vi.fn(),
    );

    const input = {
      applicantId: APPLICANT,
      kind: "voice" as const,
      contentType: "audio/webm",
      sizeBytes: 4,
    };
    await expect(service.createUploadAuthorization(input)).resolves.toMatchObject({
      provider: "SUPABASE",
      token: "opaque-token",
    });
    await service.writeOriginal(input, Buffer.from("test"));

    expect(create).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(gcsWrite).not.toHaveBeenCalled();
  });

  it("reports parity without identifiers, paths, URLs or provider errors", async () => {
    const events: RecruitmentStorageParityEvent[] = [];
    const service = new RecruitmentUploadStorageService(
      store("SUPABASE", {
        statObject: vi.fn(async () => ({ sizeBytes: 10, contentType: "application/pdf" })),
      }),
      store("GCS", {
        statObject: vi.fn(async () => {
          throw new Error(`sensitive ${APPLICANT} https://signed.example.test`);
        }),
      }),
      (event) => events.push(event),
    );
    const path = `${APPLICANT}/cv-1789700000000-${OBJECT}.pdf`;

    await service.observeUploadedObject({
      applicantId: APPLICANT,
      kind: "cv",
      contentType: "application/pdf",
      sizeBytes: 10,
      path,
    });

    expect(events).toEqual([{
      domain: "RECRUITMENT_UPLOAD",
      operation: "STAT",
      status: "SHADOW_UNAVAILABLE",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "GCS",
    }]);
    expect(JSON.stringify(events)).not.toContain(APPLICANT);
    expect(JSON.stringify(events)).not.toContain("signed.example.test");
    expect(JSON.stringify(events)).not.toContain(path);
  });

  it("refuses to record an upload whose authoritative metadata changed", async () => {
    const service = new RecruitmentUploadStorageService(
      store("SUPABASE", {
        statObject: vi.fn(async () => ({ sizeBytes: 11, contentType: "application/pdf" })),
      }),
      null,
    );

    await expect(service.observeUploadedObject({
      applicantId: APPLICANT,
      kind: "cv",
      contentType: "application/pdf",
      sizeBytes: 10,
      path: `${APPLICANT}/cv-1789700000000-${OBJECT}.pdf`,
    })).rejects.toMatchObject({ code: "INVALID_PROVIDER_RESPONSE" });
  });
});

describe("GCS recruitment shadow", () => {
  function harness(options?: { privateBucket?: boolean; metadataError?: unknown }) {
    const fileGetMetadata = vi.fn(async () => {
      if (options?.metadataError) throw options.metadataError;
      return [{ size: "12", contentType: "application/pdf" }];
    });
    const file = vi.fn(() => ({ getMetadata: fileGetMetadata }));
    const getMetadata = vi.fn(async () => [{
      iamConfiguration: {
        publicAccessPrevention: options?.privateBucket === false ? "inherited" : "enforced",
        uniformBucketLevelAccess: { enabled: true },
      },
    }]);
    const bucket = vi.fn(() => ({ file, getMetadata }));
    const storage = { bucket } as unknown as Pick<Storage, "bucket">;
    return {
      store: new GcsRecruitmentShadowStore("private-recruitment", storage),
      calls: { bucket, file, getMetadata, fileGetMetadata },
    };
  }

  const object = recruitmentObjectFromUploadedPath({
    applicantId: APPLICANT,
    kind: "cv",
    contentType: "application/pdf",
    sizeBytes: 12,
    path: `${APPLICANT}/cv-1789700000000-${OBJECT}.pdf`,
  });

  it("can stat only the exact object in a provably private bucket", async () => {
    const fixture = harness();
    await expect(fixture.store.statObject(object)).resolves.toEqual({
      sizeBytes: 12,
      contentType: "application/pdf",
    });
    expect(fixture.calls.file).toHaveBeenCalledWith(object.path);
  });

  it("refuses every GCS write path and non-private bucket", async () => {
    const fixture = harness();
    await expect(fixture.store.createUploadAuthorization(object)).rejects.toMatchObject({
      code: "WRITE_REFUSED",
    });
    await expect(fixture.store.writeOriginal(object, Buffer.alloc(12))).rejects.toMatchObject({
      code: "WRITE_REFUSED",
    });

    const publicFixture = harness({ privateBucket: false });
    await expect(publicFixture.store.statObject(object)).rejects.toMatchObject({
      code: "SHADOW_CONFIGURATION_INVALID",
    });
    expect(publicFixture.calls.fileGetMetadata).not.toHaveBeenCalled();
  });

  it("maps a missing shadow object to null without logging its path", async () => {
    const fixture = harness({ metadataError: { code: 404, message: object.path } });
    await expect(fixture.store.statObject(object)).resolves.toBeNull();
  });
});
