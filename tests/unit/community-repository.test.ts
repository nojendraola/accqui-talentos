import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";
import {
  CloudSqlCommunityRepository,
  COMMUNITY_ANNOUNCEMENTS_SQL,
  COMMUNITY_COMMENTS_SQL,
  COMMUNITY_DISCUSSIONS_SQL,
  COMMUNITY_EVENTS_SQL,
  COMMUNITY_POST_SQL,
} from "@/lib/community/cloud-sql-repository";
import {
  CommunityRepositoryError,
  SupabaseCommunityRepository,
} from "@/lib/community/repository";
import { communityRepository } from "@/lib/community/selector";
import {
  ShadowReadCommunityRepository,
  type CommunityShadowEvent,
} from "@/lib/community/shadow-repository";
import type {
  CommunityActor,
  CommunityOverview,
  CommunityPost,
  CommunityRepository,
  CommunityThread,
} from "@/lib/community/types";

const actor: CommunityActor = {
  userId: "11111111-1111-4111-8111-111111111111",
};
const postId = "22222222-2222-4222-8222-222222222222";
const createdAt = "2026-09-18T10:00:00.000Z";

const post: CommunityPost = {
  id: postId,
  title: "A discussion",
  body: "Hello",
  kind: "discussion",
  pinned: false,
  createdAt,
  authorId: actor.userId,
  authorName: "Ola",
};

const overview: CommunityOverview = {
  announcements: [],
  discussions: [post],
  events: [],
};

function fakeCommunityRepository(
  overrides: Partial<CommunityRepository> = {},
): CommunityRepository {
  return {
    async listOverview() {
      return overview;
    },
    async getPost() {
      return post;
    },
    async getThread() {
      return { post, comments: [] };
    },
    async createDiscussion() {
      return postId;
    },
    async addComment() {},
    ...overrides,
  };
}

function fakeSupabase(): SupabaseClient<Database> {
  return {} as SupabaseClient<Database>;
}

describe("CloudSqlCommunityRepository", () => {
  it("runs overview reads inside one verified actor transaction", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const identities: unknown[] = [];
    const platform: PlatformRepository = {
      async withActor(identity, operation) {
        identities.push(identity);
        const session: PlatformRepositorySession = {
          actorId: actor.userId as PlatformRepositorySession["actorId"],
          async query<Row>(text: string, values: readonly unknown[]) {
            calls.push({ text, values });
            if (text === COMMUNITY_DISCUSSIONS_SQL) {
              return {
                rows: [{
                  id: postId,
                  title: "A discussion",
                  body: "Hello",
                  kind: "discussion",
                  pinned: false,
                  created_at: new Date(createdAt),
                  author_id: actor.userId,
                } as Row],
              };
            }
            return { rows: [] };
          },
        };
        return operation(session);
      },
    };

    await expect(
      new CloudSqlCommunityRepository(platform).listOverview(
        actor,
        "2026-09-18T00:00:00.000Z",
      ),
    ).resolves.toEqual({
      announcements: [],
      discussions: [{ ...post, authorName: null }],
      events: [],
    });
    expect(identities).toEqual([actor]);
    expect(calls).toEqual([
      { text: COMMUNITY_ANNOUNCEMENTS_SQL, values: [] },
      { text: COMMUNITY_DISCUSSIONS_SQL, values: [] },
      {
        text: COMMUNITY_EVENTS_SQL,
        values: ["2026-09-18T00:00:00.000Z"],
      },
    ]);
  });

  it("parameterizes thread identifiers and maps display names", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const platform: PlatformRepository = {
      async withActor(_identity, operation) {
        return operation({
          actorId: actor.userId as PlatformRepositorySession["actorId"],
          async query<Row>(text: string, values: readonly unknown[]) {
            calls.push({ text, values });
            if (text === COMMUNITY_POST_SQL) {
              return {
                rows: [{
                  id: postId,
                  title: post.title,
                  body: post.body,
                  kind: post.kind,
                  pinned: post.pinned,
                  created_at: createdAt,
                  author_id: actor.userId,
                  author_name: "Ola",
                } as Row],
              };
            }
            return {
              rows: [{
                id: "33333333-3333-4333-8333-333333333333",
                body: "Reply",
                created_at: createdAt,
                author_id: actor.userId,
                author_name: "Ola",
              } as Row],
            };
          },
        });
      },
    };

    const thread = await new CloudSqlCommunityRepository(platform).getThread(
      actor,
      postId,
    );
    expect(thread).toEqual({
      post,
      comments: [{
        id: "33333333-3333-4333-8333-333333333333",
        body: "Reply",
        createdAt,
        authorId: actor.userId,
        authorName: "Ola",
      }],
    });
    expect(calls).toEqual([
      { text: COMMUNITY_POST_SQL, values: [postId] },
      { text: COMMUNITY_COMMENTS_SQL, values: [postId] },
    ]);
    expect(COMMUNITY_POST_SQL).not.toContain(postId);
    expect(COMMUNITY_COMMENTS_SQL).not.toContain(postId);
  });

  it("has no Cloud SQL write path", async () => {
    const repository = new CloudSqlCommunityRepository({
      async withActor() {
        throw new Error("must not connect");
      },
    });
    await expect(
      repository.createDiscussion(actor, { title: "Title", body: "Body" }),
    ).rejects.toMatchObject({ code: "COMMUNITY_CLOUDSQL_WRITES_DISABLED" });
    await expect(
      repository.addComment(actor, { postId, body: "Reply" }),
    ).rejects.toMatchObject({ code: "COMMUNITY_CLOUDSQL_WRITES_DISABLED" });
  });

  it("rejects non-canonical post identifiers before querying", async () => {
    const repository = new CloudSqlCommunityRepository({
      async withActor() {
        throw new Error("must not connect");
      },
    });
    await expect(repository.getPost(actor, "not-a-uuid")).rejects.toMatchObject({
      code: "COMMUNITY_POST_ID_INVALID",
    });
  });
});

describe("ShadowReadCommunityRepository", () => {
  it("returns Supabase authority and reports a mismatch without row data", async () => {
    const events: CommunityShadowEvent[] = [];
    const shadow = fakeCommunityRepository({
      async listOverview() {
        return { ...overview, discussions: [] };
      },
    });
    const repository = new ShadowReadCommunityRepository(
      fakeCommunityRepository(),
      shadow,
      (event) => events.push(event),
    );

    await expect(repository.listOverview(actor, createdAt)).resolves.toBe(overview);
    expect(events).toEqual([{
      domain: "community",
      operation: "overview",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
      status: "MISMATCH",
    }]);
    expect(JSON.stringify(events)).not.toContain(postId);
    expect(JSON.stringify(events)).not.toContain("Ola");
  });

  it("contains shadow failures and never sends writes to Cloud SQL", async () => {
    const events: CommunityShadowEvent[] = [];
    const shadowWrite = vi.fn();
    const primaryWrite = vi.fn(async () => postId);
    const repository = new ShadowReadCommunityRepository(
      fakeCommunityRepository({ createDiscussion: primaryWrite }),
      fakeCommunityRepository({
        async getThread(): Promise<CommunityThread | null> {
          throw new Error("provider detail containing user data");
        },
        createDiscussion: shadowWrite,
      }),
      (event) => events.push(event),
    );

    await expect(repository.getThread(actor, postId)).resolves.toEqual({
      post,
      comments: [],
    });
    await expect(
      repository.createDiscussion(actor, { title: "Title", body: "Body" }),
    ).resolves.toBe(postId);
    expect(primaryWrite).toHaveBeenCalledOnce();
    expect(shadowWrite).not.toHaveBeenCalled();
    expect(events[0]?.status).toBe("SHADOW_ERROR");
  });
});

describe("communityRepository selection", () => {
  afterEach(() => vi.restoreAllMocks());

  const staging = {
    ACCQUI_COMMUNITY_REPOSITORY_MODE: "shadow-read",
    ACCQUI_COMMUNITY_SHADOW_READS_ENABLED: "true",
    ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_INSTANCE:
      "accqui-rewards-production:europe-west2:accqui-platform-staging",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
    ACCQUI_PLATFORM_SQL_USER:
      "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
  };

  it("uses Supabase by default", () => {
    expect(
      communityRepository(fakeSupabase(), { environment: {} }),
    ).toBeInstanceOf(SupabaseCommunityRepository);
  });

  it("constructs shadow mode only for the exact staging target", () => {
    expect(
      communityRepository(fakeSupabase(), {
        environment: staging,
        cloudSql: () => fakeCommunityRepository(),
      }),
    ).toBeInstanceOf(ShadowReadCommunityRepository);
  });

  it("requires an extra production approval and exact production identity", () => {
    const production = {
      ...staging,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
    expect(() =>
      communityRepository(fakeSupabase(), {
        environment: production,
        cloudSql: () => fakeCommunityRepository(),
      }),
    ).toThrowError(
      expect.objectContaining({ code: "COMMUNITY_CLOUDSQL_TARGET_REFUSED" }),
    );
    expect(
      communityRepository(fakeSupabase(), {
        environment: {
          ...production,
          ACCQUI_COMMUNITY_PRODUCTION_SHADOW_READS_APPROVED: "true",
        },
        cloudSql: () => fakeCommunityRepository(),
      }),
    ).toBeInstanceOf(ShadowReadCommunityRepository);
  });

  it("fails closed for a write flag, closed gate, or unknown mode", () => {
    for (const environment of [
      { ...staging, ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED: "true" },
      { ...staging, ACCQUI_COMMUNITY_SHADOW_READS_ENABLED: "false" },
    ]) {
      expect(() =>
        communityRepository(fakeSupabase(), {
          environment,
          cloudSql: () => fakeCommunityRepository(),
        }),
      ).toThrowError(
        expect.objectContaining({ code: "COMMUNITY_SHADOW_GATE_CLOSED" }),
      );
    }
    expect(() =>
      communityRepository(fakeSupabase(), {
        environment: { ACCQUI_COMMUNITY_REPOSITORY_MODE: "cloud-sql" },
      }),
    ).toThrowError(
      expect.objectContaining({ code: "COMMUNITY_REPOSITORY_MODE_INVALID" }),
    );
  });
});

describe("repository errors", () => {
  it("never exposes a provider cause in its message", () => {
    const error = new CommunityRepositoryError(
      "COMMUNITY_CLOUDSQL_READ_FAILED",
      new Error("private row data"),
    );
    expect(error.message).toBe("The community repository operation failed.");
    expect(error.message).not.toContain("private row data");
  });
});
