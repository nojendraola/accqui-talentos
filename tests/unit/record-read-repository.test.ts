import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  CloudSqlRecordReadRepository,
  RECORD_ACCESS_SQL,
  RECORD_INVITATION_SQL,
  RECORD_PHOTOS_SQL,
  RECORD_ROOMS_SQL,
  RECORD_ROW_SQL,
} from "@/lib/record/cloud-sql";
import {
  RecordRepositoryError,
  type RecordReadRepository,
  type RenterRecordSnapshot,
} from "@/lib/record/contract";
import {
  recordReadRepository,
  resolveRecordReadMode,
} from "@/lib/record/selector";
import {
  ShadowRecordReadRepository,
  type RecordShadowEvent,
} from "@/lib/record/shadow";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";

const actor = { userId: "11111111-1111-4111-8111-111111111111" };
const recordId = "22222222-2222-4222-8222-222222222222";
const tokenHash = "a".repeat(64);
const snapshot: RenterRecordSnapshot = {
  allowed: true,
  record: null,
  rooms: [],
  photos: [],
};

function repository(
  overrides: Partial<RecordReadRepository> = {},
): RecordReadRepository {
  return {
    async getRenterRecord() { return snapshot; },
    async getInvitationByTokenHash() { return null; },
    ...overrides,
  };
}

describe("record repository selection", () => {
  const base = {
    ACCQUI_RECORD_READ_MODE: "shadow",
    ACCQUI_RECORD_CLOUDSQL_SHADOW_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  };

  it("defaults to Supabase and exposes no Cloud SQL authority mode", () => {
    expect(resolveRecordReadMode({})).toBe("supabase");
    expect(() => resolveRecordReadMode({ ACCQUI_RECORD_READ_MODE: "cloud-sql" }))
      .toThrowError(expect.objectContaining({
        code: "RECORD_SHADOW_CONFIGURATION_INVALID",
      } satisfies Partial<RecordRepositoryError>));
  });

  it("allows the exact staging target only", () => {
    expect(resolveRecordReadMode({
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-staging",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    })).toBe("shadow");
  });

  it("requires explicit production approval and rejects a write flag", () => {
    const production = {
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
    expect(() => resolveRecordReadMode(production)).toThrowError();
    expect(resolveRecordReadMode({
      ...production,
      ACCQUI_RECORD_PRODUCTION_SHADOW_READS_APPROVED: "true",
    })).toBe("shadow");
    expect(() => resolveRecordReadMode({
      ...production,
      ACCQUI_RECORD_PRODUCTION_SHADOW_READS_APPROVED: "true",
      ACCQUI_RECORD_CLOUDSQL_WRITES_ENABLED: "true",
    })).toThrowError();
  });

  it("does not construct Cloud SQL in default mode", () => {
    const source = repository();
    const cloudSql = vi.fn(() => repository());
    const fakeClient = {} as Parameters<typeof recordReadRepository>[0];
    expect(recordReadRepository(fakeClient, {
      environment: {},
      factories: { supabase: () => source, cloudSql },
    })).toBe(source);
    expect(cloudSql).not.toHaveBeenCalled();
  });
});

describe("CloudSqlRecordReadRepository", () => {
  it("uses the exact actor context and parameterises record children", async () => {
    const identities: unknown[] = [];
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const platform: PlatformRepository = {
      async withActor(identity, operation) {
        identities.push(identity);
        const session: PlatformRepositorySession = {
          actorId: actor.userId as PlatformRepositorySession["actorId"],
          async query<Row>(text: string, values: readonly unknown[]) {
            calls.push({ text, values });
            if (text === RECORD_ACCESS_SQL) return { rows: [{ id: "invite" }] as Row[] };
            if (text === RECORD_ROW_SQL) {
              return { rows: [{
                id: recordId,
                user_id: actor.userId,
                address_line: "1 Example Street",
                city: "London",
                postcode: "E1 1AA",
                move_in_date: "2026-09-01",
                notes: null,
                created_at: new Date("2026-09-01T10:00:00Z"),
                updated_at: new Date("2026-09-01T10:00:00Z"),
                last_exported_at: null,
              }] as Row[] };
            }
            if (text === RECORD_ROOMS_SQL || text === RECORD_PHOTOS_SQL) {
              return { rows: [] as Row[] };
            }
            throw new Error("unexpected query");
          },
        };
        return operation(session);
      },
    };
    const invitationReader: PlatformSqlExecutor = {
      async query() { return { rows: [] }; },
    };
    const repo = new CloudSqlRecordReadRepository(platform, invitationReader);
    await expect(repo.getRenterRecord(actor)).resolves.toMatchObject({
      allowed: true,
      record: { id: recordId, user_id: actor.userId },
    });
    expect(identities).toEqual([actor]);
    expect(calls.slice(2).map((call) => call.values)).toEqual([
      [recordId],
      [recordId],
    ]);
    expect(RECORD_ROW_SQL).not.toContain(actor.userId);
  });

  it("passes only the canonical token hash to the invitation function", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const repo = new CloudSqlRecordReadRepository(
      { withActor: vi.fn() },
      { query },
    );
    await expect(repo.getInvitationByTokenHash(tokenHash)).resolves.toBeNull();
    expect(query).toHaveBeenCalledWith(RECORD_INVITATION_SQL, [tokenHash]);
    await expect(repo.getInvitationByTokenHash("plaintext-token"))
      .rejects.toMatchObject({ code: "RECORD_TOKEN_HASH_INVALID" });
  });
});

describe("record shadow comparison", () => {
  it("returns Supabase and emits status-only telemetry", async () => {
    const events: RecordShadowEvent[] = [];
    const source = repository();
    const target = repository({
      async getRenterRecord() {
        return { ...snapshot, allowed: false };
      },
    });
    const repo = new ShadowRecordReadRepository(
      source,
      target,
      (event) => events.push(event),
    );
    await expect(repo.getRenterRecord(actor)).resolves.toBe(snapshot);
    expect(events).toEqual([{
      domain: "MOVE_IN_RECORD_READS",
      operation: "renter_record",
      status: "MISMATCH",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    }]);
    expect(JSON.stringify(events)).not.toContain(actor.userId);
  });

  it("contains target failures without exposing provider details", async () => {
    const events: RecordShadowEvent[] = [];
    const repo = new ShadowRecordReadRepository(
      repository(),
      repository({ async getInvitationByTokenHash() { throw new Error("secret detail"); } }),
      (event) => events.push(event),
    );
    await expect(repo.getInvitationByTokenHash(tokenHash)).resolves.toBeNull();
    expect(events[0]?.status).toBe("SHADOW_UNAVAILABLE");
    expect(JSON.stringify(events)).not.toContain("secret detail");
  });
});

describe("bounded source and page wiring", () => {
  it("keeps exact UID and token hash predicates in the Supabase adapter", () => {
    const source = readFileSync(
      new URL("../../src/lib/record/supabase.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain('.eq("accepted_by", userId)');
    expect(source).toContain('.eq("user_id", userId)');
    expect(source).toContain('.eq("token_hash", tokenHash)');
    expect(source).not.toContain(".or(");
  });

  it("routes both Record pages through the repository", () => {
    for (const path of [
      "../../src/app/record/page.tsx",
      "../../src/app/record/accept/[token]/page.tsx",
    ]) {
      const page = readFileSync(new URL(path, import.meta.url), "utf8");
      expect(page).toContain("recordReadRepository");
      expect(page).not.toContain(".from(");
    }
  });

  it("contains no mutation SQL in the Cloud SQL adapter", () => {
    const source = readFileSync(
      new URL("../../src/lib/record/cloud-sql.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/\b(?:insert|update|delete|truncate)\b/iu);
  });
});
