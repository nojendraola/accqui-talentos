import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";
import {
  CloudSqlCommunityRepository,
  COMMUNITY_ADD_COMMENT_SQL,
  COMMUNITY_ADMIN_CONTEXT_SQL,
  COMMUNITY_ADMIN_ANNOUNCEMENTS_SQL,
  COMMUNITY_ADMIN_EVENTS_SQL,
  COMMUNITY_ANNOUNCEMENTS_SQL,
  COMMUNITY_COMMENTS_SQL,
  COMMUNITY_CREATE_ANNOUNCEMENT_SQL,
  COMMUNITY_CREATE_DISCUSSION_SQL,
  COMMUNITY_CREATE_EVENT_SQL,
  COMMUNITY_DELETE_EVENT_SQL,
  COMMUNITY_DELETE_POST_SQL,
  COMMUNITY_DISCUSSIONS_SQL,
  COMMUNITY_EVENTS_SQL,
  COMMUNITY_POST_SQL,
  COMMUNITY_SET_PINNED_SQL,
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
    async getAdminContext() {
      return { email: "founder@accqui.test", role: "super_admin" };
    },
    async listAdminOverview() {
      return { announcements: [], events: [] };
    },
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
    async createAnnouncement() {
      return postId;
    },
    async createEvent() {
      return postId;
    },
    async deletePost() {
      return true;
    },
    async deleteEvent() {
      return true;
    },
    async setPinned() {
      return true;
    },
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

  it("parameterizes writes inside the verified actor transaction", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const commentId = "33333333-3333-4333-8333-333333333333";
    const repository = new CloudSqlCommunityRepository({
      async withActor(identity, operation) {
        expect(identity).toEqual(actor);
        return operation({
          actorId: actor.userId as PlatformRepositorySession["actorId"],
          async query<Row>(text: string, values: readonly unknown[]) {
            calls.push({ text, values });
            return {
              rows: [{
                id: text === COMMUNITY_CREATE_DISCUSSION_SQL ? postId : commentId,
              } as Row],
            };
          },
        });
      },
    });

    await expect(
      repository.createDiscussion(actor, { title: "Title", body: "Body" }),
    ).resolves.toBe(postId);
    await expect(
      repository.addComment(actor, { postId, body: "Reply" }),
    ).resolves.toBeUndefined();
    expect(calls).toEqual([
      {
        text: COMMUNITY_CREATE_DISCUSSION_SQL,
        values: ["Title", "Body"],
      },
      {
        text: COMMUNITY_ADD_COMMENT_SQL,
        values: [postId, "Reply"],
      },
    ]);
    expect(COMMUNITY_CREATE_DISCUSSION_SQL).not.toContain("Title");
    expect(COMMUNITY_ADD_COMMENT_SQL).not.toContain(postId);
  });

  it("routes every admin mutation through actor-bound database functions", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const eventId = "44444444-4444-4444-8444-444444444444";
    const repository = new CloudSqlCommunityRepository({
      async withActor(identity, operation) {
        expect(identity).toEqual(actor);
        return operation({
          actorId: actor.userId as PlatformRepositorySession["actorId"],
          async query<Row>(text: string, values: readonly unknown[]) {
            calls.push({ text, values });
            if (text === COMMUNITY_ADMIN_CONTEXT_SQL) {
              return {
                rows: [{
                  email: "founder@accqui.test",
                  role: "super_admin",
                } as Row],
              };
            }
            if (text === COMMUNITY_CREATE_ANNOUNCEMENT_SQL) {
              return { rows: [{ id: postId } as Row] };
            }
            if (text === COMMUNITY_CREATE_EVENT_SQL) {
              return { rows: [{ id: eventId } as Row] };
            }
            return { rows: [{ changed: true } as Row] };
          },
        });
      },
    });

    await expect(repository.getAdminContext(actor)).resolves.toEqual({
      email: "founder@accqui.test",
      role: "super_admin",
    });
    await expect(repository.createAnnouncement(actor, {
      title: "News",
      body: "Update",
      pinned: true,
    })).resolves.toBe(postId);
    await expect(repository.createEvent(actor, {
      title: "Meet-up",
      description: "Details",
      startsAt: createdAt,
      location: "London",
      url: "https://accqui.com/events/meet-up",
    })).resolves.toBe(eventId);
    await expect(repository.setPinned(actor, postId, false)).resolves.toBe(true);
    await expect(repository.deletePost(actor, postId)).resolves.toBe(true);
    await expect(repository.deleteEvent(actor, eventId)).resolves.toBe(true);

    expect(calls).toEqual([
      { text: COMMUNITY_ADMIN_CONTEXT_SQL, values: [] },
      {
        text: COMMUNITY_CREATE_ANNOUNCEMENT_SQL,
        values: ["News", "Update", true],
      },
      {
        text: COMMUNITY_CREATE_EVENT_SQL,
        values: [
          "Meet-up",
          "Details",
          createdAt,
          "London",
          "https://accqui.com/events/meet-up",
        ],
      },
      { text: COMMUNITY_SET_PINNED_SQL, values: [postId, false] },
      { text: COMMUNITY_DELETE_POST_SQL, values: [postId] },
      { text: COMMUNITY_DELETE_EVENT_SQL, values: [eventId] },
    ]);
  });

  it("authorizes and maps the bounded admin overview in one actor transaction", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const eventId = "44444444-4444-4444-8444-444444444444";
    const repository = new CloudSqlCommunityRepository({
      async withActor(identity, operation) {
        expect(identity).toEqual(actor);
        return operation({
          actorId: actor.userId as PlatformRepositorySession["actorId"],
          async query<Row>(text: string, values: readonly unknown[]) {
            calls.push({ text, values });
            if (text === COMMUNITY_ADMIN_CONTEXT_SQL) {
              return {
                rows: [{
                  email: "founder@accqui.test",
                  role: "super_admin",
                } as Row],
              };
            }
            if (text === COMMUNITY_ADMIN_ANNOUNCEMENTS_SQL) {
              return {
                rows: [{
                  id: postId,
                  title: "Announcement",
                  body: "Update",
                  kind: "announcement",
                  pinned: true,
                  created_at: createdAt,
                  author_id: actor.userId,
                } as Row],
              };
            }
            return {
              rows: [{
                id: eventId,
                title: "Meet-up",
                description: null,
                starts_at: createdAt,
                location: "London",
                url: null,
              } as Row],
            };
          },
        });
      },
    });

    await expect(repository.listAdminOverview(actor)).resolves.toEqual({
      announcements: [{
        id: postId,
        title: "Announcement",
        body: "Update",
        kind: "announcement",
        pinned: true,
        createdAt,
        authorId: actor.userId,
        authorName: null,
      }],
      events: [{
        id: eventId,
        title: "Meet-up",
        description: null,
        startsAt: createdAt,
        location: "London",
        url: null,
      }],
    });
    expect(calls).toEqual([
      { text: COMMUNITY_ADMIN_CONTEXT_SQL, values: [] },
      { text: COMMUNITY_ADMIN_ANNOUNCEMENTS_SQL, values: [] },
      { text: COMMUNITY_ADMIN_EVENTS_SQL, values: [] },
    ]);
  });

  it("refuses admin overview reads before querying domain rows", async () => {
    const calls: string[] = [];
    const repository = new CloudSqlCommunityRepository({
      async withActor(_identity, operation) {
        return operation({
          actorId: actor.userId as PlatformRepositorySession["actorId"],
          async query<Row>(text: string) {
            calls.push(text);
            return { rows: [] as Row[] };
          },
        });
      },
    });

    await expect(repository.listAdminOverview(actor)).rejects.toMatchObject({
      code: "COMMUNITY_ADMIN_REQUIRED",
    });
    expect(calls).toEqual([COMMUNITY_ADMIN_CONTEXT_SQL]);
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

describe("SupabaseCommunityRepository", () => {
  it("reauthorizes with the session client before using privileged admin writes", async () => {
    const sessionTables: string[] = [];
    const privilegedTables: string[] = [];
    const sessionDb = {
      from(table: string) {
        sessionTables.push(table);
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return {
                      data: {
                        email: "founder@accqui.test",
                        role: "super_admin",
                      },
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient<Database>;
    const adminDb = {
      from(table: string) {
        privilegedTables.push(table);
        if (table === "audit_logs") {
          return {
            async insert() {
              return { error: null };
            },
          };
        }
        return {
          insert() {
            return {
              select() {
                return {
                  async single() {
                    return { data: { id: postId }, error: null };
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient<Database>;
    const createAdminDb = vi.fn(() => adminDb);
    const repository = new SupabaseCommunityRepository(
      sessionDb,
      createAdminDb,
    );

    await expect(repository.createAnnouncement(actor, {
      title: "News",
      body: "Update",
      pinned: true,
    })).resolves.toBe(postId);
    expect(sessionTables).toEqual(["profiles"]);
    expect(createAdminDb).toHaveBeenCalledOnce();
    expect(privilegedTables).toEqual(["community_posts", "audit_logs"]);
  });

  it("does not construct the privileged client for session-bound reads", async () => {
    const sessionDb = {
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: null, error: null };
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient<Database>;
    const createAdminDb = vi.fn(() => fakeSupabase());
    const repository = new SupabaseCommunityRepository(
      sessionDb,
      createAdminDb,
    );

    await expect(repository.getAdminContext(actor)).resolves.toBeNull();
    expect(createAdminDb).not.toHaveBeenCalled();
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

  it("uses Supabase by default", async () => {
    await expect(
      communityRepository({
        environment: {},
        supabase: async () =>
          new SupabaseCommunityRepository(fakeSupabase(), fakeSupabase),
      }),
    ).resolves.toBeInstanceOf(SupabaseCommunityRepository);
  });

  it("constructs shadow mode only for the exact staging target", async () => {
    await expect(
      communityRepository({
        environment: staging,
        supabase: async () => fakeCommunityRepository(),
        cloudSql: () => fakeCommunityRepository(),
      }),
    ).resolves.toBeInstanceOf(ShadowReadCommunityRepository);
  });

  it("requires an extra production shadow approval and exact identity", async () => {
    const production = {
      ...staging,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
    await expect(
      communityRepository({
        environment: production,
        supabase: async () => fakeCommunityRepository(),
        cloudSql: () => fakeCommunityRepository(),
      }),
    ).rejects.toThrowError(
      expect.objectContaining({ code: "COMMUNITY_SHADOW_GATE_CLOSED" }),
    );
    await expect(
      communityRepository({
        environment: {
          ...production,
          ACCQUI_COMMUNITY_PRODUCTION_SHADOW_READS_APPROVED: "true",
        },
        supabase: async () => fakeCommunityRepository(),
        cloudSql: () => fakeCommunityRepository(),
      }),
    ).resolves.toBeInstanceOf(ShadowReadCommunityRepository);
  });

  it("selects Cloud SQL authority without constructing Supabase", async () => {
    const supabase = vi.fn(async () => fakeCommunityRepository());
    const cloudSql = fakeCommunityRepository();
    await expect(
      communityRepository({
        environment: {
          ...staging,
          ACCQUI_COMMUNITY_REPOSITORY_MODE: "cloud-sql",
          ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED: "true",
          ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
        },
        supabase,
        cloudSql: () => cloudSql,
      }),
    ).resolves.toBe(cloudSql);
    expect(supabase).not.toHaveBeenCalled();
  });

  it("fails closed for a write flag, closed gate, or unknown mode", async () => {
    for (const environment of [
      { ...staging, ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED: "true" },
      { ...staging, ACCQUI_COMMUNITY_SHADOW_READS_ENABLED: "false" },
    ]) {
      await expect(
        communityRepository({
          environment,
          supabase: async () => fakeCommunityRepository(),
          cloudSql: () => fakeCommunityRepository(),
        }),
      ).rejects.toThrowError(
        expect.objectContaining({ code: "COMMUNITY_SHADOW_GATE_CLOSED" }),
      );
    }
    await expect(
      communityRepository({
        environment: { ACCQUI_COMMUNITY_REPOSITORY_MODE: "dual-write" },
        supabase: async () => fakeCommunityRepository(),
      }),
    ).rejects.toThrowError(
      expect.objectContaining({ code: "COMMUNITY_REPOSITORY_MODE_INVALID" }),
    );
  });

  it("requires Identity Platform and refuses production authority", async () => {
    const cloudSql = () => fakeCommunityRepository();
    await expect(
      communityRepository({
        environment: {
          ...staging,
          ACCQUI_COMMUNITY_REPOSITORY_MODE: "cloud-sql",
          ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED: "true",
        },
        cloudSql,
      }),
    ).rejects.toMatchObject({ code: "COMMUNITY_CLOUDSQL_TARGET_REFUSED" });

    const production = {
      ...staging,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
      ACCQUI_COMMUNITY_REPOSITORY_MODE: "cloud-sql",
      ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED: "true",
      ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
    };
    await expect(
      communityRepository({ environment: production, cloudSql }),
    ).rejects.toMatchObject({ code: "COMMUNITY_CLOUDSQL_TARGET_REFUSED" });
    await expect(
      communityRepository({
        environment: {
          ...production,
          ACCQUI_COMMUNITY_PRODUCTION_AUTHORITY_APPROVED: "true",
          ACCQUI_COMMUNITY_SUPABASE_WRITE_FREEZE_CONFIRMED: "true",
        },
        cloudSql,
      }),
    ).rejects.toMatchObject({ code: "COMMUNITY_CLOUDSQL_TARGET_REFUSED" });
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
