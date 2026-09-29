import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  MEMBER_BETA_TESTER_SQL,
  MEMBER_FEATURE_REQUESTS_SQL,
  MEMBER_NOTIFICATIONS_SQL,
  MEMBER_UNREAD_NOTIFICATION_COUNT_SQL,
  CloudSqlMemberReadRepository,
} from "@/lib/member/cloud-sql";
import {
  MemberRepositoryError,
  type MemberActor,
  type MemberReadRepository,
} from "@/lib/member/contract";
import {
  memberReadRepository,
  resolveMemberReadMode,
} from "@/lib/member/selector";
import {
  ShadowMemberReadRepository,
  type MemberShadowEvent,
} from "@/lib/member/shadow";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";

const actor: MemberActor = {
  userId: "11111111-1111-4111-8111-111111111111",
};

function repository(
  overrides: Partial<MemberReadRepository> = {},
): MemberReadRepository {
  return {
    async getNotificationSnapshot() {
      return { notifications: [], unreadCount: 0 };
    },
    async getBetaTester() { return null; },
    async listFeatureRequests() { return []; },
    ...overrides,
  };
}

function platform(
  run: (text: string, values: readonly unknown[]) => unknown[],
  identities: unknown[],
): PlatformRepository {
  return {
    async withActor(identity, operation) {
      identities.push(identity);
      const session: PlatformRepositorySession = {
        actorId: actor.userId as PlatformRepositorySession["actorId"],
        async query<Row>(text: string, values: readonly unknown[]) {
          return { rows: run(text, values) as Row[] };
        },
      };
      return operation(session);
    },
  };
}

describe("member repository selection", () => {
  const base = {
    ACCQUI_MEMBER_READ_MODE: "shadow",
    ACCQUI_MEMBER_CLOUDSQL_SHADOW_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  };

  it("defaults to Supabase and exposes no Cloud SQL authority mode", () => {
    expect(resolveMemberReadMode({})).toBe("supabase");
    expect(() => resolveMemberReadMode({ ACCQUI_MEMBER_READ_MODE: "cloud-sql" }))
      .toThrowError(expect.objectContaining({
        code: "MEMBER_SHADOW_CONFIGURATION_INVALID",
      } satisfies Partial<MemberRepositoryError>));
  });

  it("allows only the exact staging target", () => {
    expect(resolveMemberReadMode({
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-staging",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    })).toBe("shadow");
  });

  it("requires explicit production approval and refuses any write flag", () => {
    const production = {
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
    expect(() => resolveMemberReadMode(production)).toThrowError();
    expect(resolveMemberReadMode({
      ...production,
      ACCQUI_MEMBER_PRODUCTION_SHADOW_READS_APPROVED: "true",
    })).toBe("shadow");
    expect(() => resolveMemberReadMode({
      ...production,
      ACCQUI_MEMBER_PRODUCTION_SHADOW_READS_APPROVED: "true",
      ACCQUI_MEMBER_CLOUDSQL_WRITES_ENABLED: "true",
    })).toThrowError();
  });

  it("does not construct Cloud SQL in default mode", () => {
    const source = repository();
    const cloudSql = vi.fn(() => repository());
    expect(memberReadRepository({
      environment: {},
      factories: { supabase: () => source, cloudSql },
    })).toBe(source);
    expect(cloudSql).not.toHaveBeenCalled();
  });
});

describe("CloudSqlMemberReadRepository", () => {
  it("runs notification reads under the exact actor with a bounded parameter", async () => {
    const identities: unknown[] = [];
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const repo = new CloudSqlMemberReadRepository(platform((text, values) => {
      calls.push({ text, values });
      if (text === MEMBER_UNREAD_NOTIFICATION_COUNT_SQL) {
        return [{ unread_count: 2 }];
      }
      if (text === MEMBER_NOTIFICATIONS_SQL) {
        return [{
          id: "22222222-2222-4222-8222-222222222222",
          kind: "status",
          title: "Update",
          body: null,
          url: "/portal",
          read_at: null,
          created_at: new Date("2026-09-18T10:00:00.000Z"),
        }];
      }
      throw new Error("unexpected query");
    }, identities));

    await expect(repo.getNotificationSnapshot(actor, 15)).resolves.toEqual({
      notifications: [{
        id: "22222222-2222-4222-8222-222222222222",
        kind: "status",
        title: "Update",
        body: null,
        url: "/portal",
        readAt: null,
        createdAt: "2026-09-18T10:00:00.000Z",
      }],
      unreadCount: 2,
    });
    expect(identities).toEqual([{ userId: actor.userId }]);
    expect(calls[1]?.values).toEqual([15]);
    expect(MEMBER_NOTIFICATIONS_SQL).toContain("app_identity.current_user_id()");
  });

  it("uses actor context for beta and feature-board reads", async () => {
    const identities: unknown[] = [];
    const repo = new CloudSqlMemberReadRepository(platform((text) => {
      if (text === MEMBER_BETA_TESTER_SQL) {
        return [{
          level: "gold",
          bugs_found: 4,
          feedback_count: 3,
          suggestions: 2,
          joined_at: new Date("2026-09-01T09:00:00.000Z"),
        }];
      }
      if (text === MEMBER_FEATURE_REQUESTS_SQL) {
        return [{
          id: "33333333-3333-4333-8333-333333333333",
          title: "Feature",
          description: null,
          votes: 7,
          status: "planned",
          created_at: new Date("2026-09-02T09:00:00.000Z"),
        }];
      }
      throw new Error("unexpected query");
    }, identities));

    await expect(repo.getBetaTester(actor)).resolves.toMatchObject({
      level: "gold",
      bugsFound: 4,
    });
    await expect(repo.listFeatureRequests(actor)).resolves.toMatchObject([
      { title: "Feature", votes: 7 },
    ]);
    await expect(repo.listFeatureRequests()).rejects.toMatchObject({
      code: "MEMBER_ACTOR_INVALID",
    });
    expect(identities).toEqual([
      { userId: actor.userId },
      { userId: actor.userId },
    ]);
  });
});

describe("ShadowMemberReadRepository", () => {
  it("returns Supabase and emits only status on mismatch", async () => {
    const events: MemberShadowEvent[] = [];
    const source = repository({
      async getBetaTester() {
        return {
          level: "bronze",
          bugsFound: 0,
          feedbackCount: 0,
          suggestions: 0,
          joinedAt: "2026-09-18T10:00:00.000Z",
        };
      },
    });
    const shadow = repository({
      async getBetaTester() { return null; },
    });
    const repo = new ShadowMemberReadRepository(
      source,
      shadow,
      (event) => events.push(event),
    );
    await expect(repo.getBetaTester(actor)).resolves.toMatchObject({
      level: "bronze",
    });
    expect(events[0]?.status).toBe("MISMATCH");
    expect(JSON.stringify(events)).not.toContain(actor.userId);
    expect(JSON.stringify(events)).not.toContain("bronze");
  });

  it("skips Cloud SQL for a signed-out public feature-board read", async () => {
    const events: MemberShadowEvent[] = [];
    const cloudRead = vi.fn();
    const repo = new ShadowMemberReadRepository(
      repository(),
      repository({ listFeatureRequests: cloudRead }),
      (event) => events.push(event),
    );
    await expect(repo.listFeatureRequests()).resolves.toEqual([]);
    expect(cloudRead).not.toHaveBeenCalled();
    expect(events[0]?.status).toBe("SHADOW_SKIPPED_SIGNED_OUT");
  });
});

describe("bounded call sites", () => {
  it("moves all selected reads behind the member repository", () => {
    for (const path of [
      "../../src/components/NotificationBell.tsx",
      "../../src/app/beta/page.tsx",
      "../../src/app/feedback/page.tsx",
    ]) {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      expect(source).not.toContain("@/lib/supabase/");
    }
    expect(readFileSync(
      new URL("../../src/app/beta/page.tsx", import.meta.url),
      "utf8",
    )).not.toContain('.eq("email"');
  });

  it("keeps beta writes on Supabase and messaging behind its own provider boundary", () => {
    for (const path of [
      "../../src/app/beta/actions.ts",
      "../../src/app/beta/bug-actions.ts",
      "../../src/app/feedback/actions.ts",
    ]) {
      expect(readFileSync(new URL(path, import.meta.url), "utf8"))
        .toContain("supabase");
    }
    const notifications = readFileSync(
      new URL("../../src/lib/notifications.ts", import.meta.url),
      "utf8",
    );
    expect(notifications).toContain("@/lib/messaging");
    expect(notifications).not.toContain("@/lib/supabase/");
    const cloudSql = readFileSync(
      new URL("../../src/lib/member/cloud-sql.ts", import.meta.url),
      "utf8",
    );
    expect(cloudSql).not.toMatch(
      /\b(?:insert|update|delete|merge|truncate)\b\s+(?:into|from|public\.)/iu,
    );
  });
});
