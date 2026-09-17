import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLOUD_SQL_WAITLIST_JOIN,
  CloudSqlWaitlistRepository,
  platformWaitlistRepository,
  SupabaseWaitlistRepository,
  WaitlistRepositoryError,
  type WaitlistJoinCommand,
} from "@/lib/platform/waitlist-repository";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import type { Database } from "@/lib/supabase/types";

afterEach(() => vi.unstubAllEnvs());

const giveaway = {
  fullName: "Ola Renter",
  email: "ola@example.com",
  postcode: "SW1A 1AA",
  address: "1 Example Street, London",
  instagramHandle: "ola.rents",
};

const command: WaitlistJoinCommand = {
  email: giveaway.email,
  city: "London",
  source: "waitlist-giveaway",
  userAgent: "test-agent",
  referrer: "https://accqui.com/",
  giveaway,
};

type DbOptions = {
  insertError?: { code: string; message: string } | null;
  lookup?: {
    data: {
      id: string;
      full_name: string | null;
      postcode: string | null;
      address: string | null;
      instagram_handle: string | null;
    } | null;
    error: { code: string } | null;
  };
  updateError?: { code: string } | null;
};

function fakeDb(options: DbOptions = {}) {
  const inserts: unknown[] = [];
  const updates: unknown[] = [];
  let lookupCount = 0;

  const db = {
    from(table: string) {
      expect(table).toBe("waitlist");
      return {
        async insert(row: unknown) {
          inserts.push(row);
          return { error: options.insertError ?? null };
        },
        select() {
          return {
            ilike() {
              return {
                limit() {
                  return {
                    async maybeSingle() {
                      lookupCount += 1;
                      return (
                        options.lookup ?? {
                          data: null,
                          error: null,
                        }
                      );
                    },
                  };
                },
              };
            },
          };
        },
        update(patch: unknown) {
          updates.push(patch);
          return {
            async eq() {
              return { error: options.updateError ?? null };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient<Database>;

  return {
    db,
    inserts,
    updates,
    lookupCount: () => lookupCount,
  };
}

describe("SupabaseWaitlistRepository", () => {
  it("creates a new giveaway entry without exposing a provider row", async () => {
    const fake = fakeDb();
    const repository = new SupabaseWaitlistRepository(fake.db);

    await expect(repository.join(command)).resolves.toBe("created");
    expect(fake.inserts).toEqual([
      {
        email: "ola@example.com",
        city: "London",
        source: "waitlist-giveaway",
        user_agent: "test-agent",
        referrer: "https://accqui.com/",
        full_name: "Ola Renter",
        postcode: "SW1A 1AA",
        address: "1 Example Street, London",
        instagram_handle: "ola.rents",
        instagram_verification_status: "pending",
      },
    ]);
    expect(fake.lookupCount()).toBe(0);
  });

  it("treats a plain duplicate as success without reading the existing row", async () => {
    const fake = fakeDb({
      insertError: { code: "23505", message: "duplicate" },
    });
    const repository = new SupabaseWaitlistRepository(fake.db);

    await expect(
      repository.join({ ...command, giveaway: null }),
    ).resolves.toBe("already_exists");
    expect(fake.lookupCount()).toBe(0);
    expect(fake.updates).toEqual([]);
  });

  it("fills only blank giveaway fields on an existing email", async () => {
    const fake = fakeDb({
      insertError: { code: "23505", message: "duplicate" },
      lookup: {
        data: {
          id: "11111111-1111-4111-8111-111111111111",
          full_name: "Existing Name",
          postcode: null,
          address: null,
          instagram_handle: null,
        },
        error: null,
      },
    });
    const repository = new SupabaseWaitlistRepository(fake.db);

    await expect(repository.join(command)).resolves.toBe("giveaway_completed");
    expect(fake.updates).toEqual([
      {
        postcode: "SW1A 1AA",
        address: "1 Example Street, London",
        instagram_handle: "ola.rents",
        instagram_verification_status: "pending",
      },
    ]);
  });

  it("does not overwrite an already completed giveaway entry", async () => {
    const fake = fakeDb({
      insertError: { code: "23505", message: "duplicate" },
      lookup: {
        data: {
          id: "11111111-1111-4111-8111-111111111111",
          full_name: "Existing Name",
          postcode: "E1 1AA",
          address: "Existing Address",
          instagram_handle: "existing",
        },
        error: null,
      },
    });
    const repository = new SupabaseWaitlistRepository(fake.db);

    await expect(repository.join(command)).resolves.toBe("already_exists");
    expect(fake.updates).toEqual([]);
  });

  it("wraps a non-duplicate insert failure without exposing its message", async () => {
    const fake = fakeDb({
      insertError: { code: "42501", message: "sensitive provider detail" },
    });
    const repository = new SupabaseWaitlistRepository(fake.db);

    await expect(repository.join(command)).rejects.toMatchObject({
      name: "WaitlistRepositoryError",
      code: "42501",
      message: "The waitlist repository operation failed.",
    } satisfies Partial<WaitlistRepositoryError>);
  });
});

describe("CloudSqlWaitlistRepository", () => {
  it.each(["created", "giveaway_completed", "already_exists"] as const)(
    "returns the validated %s business outcome",
    async (outcome) => {
      const calls: Array<{ text: string; values: readonly unknown[] }> = [];
      const db: PlatformSqlExecutor = {
        async query<Row>(text: string, values: readonly unknown[]) {
          calls.push({ text, values });
          return { rows: [{ outcome } as Row] };
        },
      };
      const repository = new CloudSqlWaitlistRepository(db);

      await expect(repository.join(command)).resolves.toBe(outcome);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.text).toBe(CLOUD_SQL_WAITLIST_JOIN);
      expect(calls[0]?.values).toEqual([
        "ola@example.com",
        "London",
        "waitlist-giveaway",
        "test-agent",
        "https://accqui.com/",
        "Ola Renter",
        "SW1A 1AA",
        "1 Example Street, London",
        "ola.rents",
        true,
      ]);
      expect(CLOUD_SQL_WAITLIST_JOIN).toContain(
        "accqui_runtime.join_waitlist",
      );
    },
  );

  it("passes null giveaway values for a plain signup", async () => {
    const calls: readonly unknown[][] = [];
    const mutableCalls = calls as unknown as unknown[][];
    const db: PlatformSqlExecutor = {
      async query<Row>(_text: string, values: readonly unknown[]) {
        mutableCalls.push([...values]);
        return { rows: [{ outcome: "already_exists" } as Row] };
      },
    };
    const repository = new CloudSqlWaitlistRepository(db);

    await repository.join({ ...command, giveaway: null });
    expect(calls[0]?.slice(5)).toEqual([null, null, null, null, false]);
  });

  it("fails closed when Cloud SQL does not return a known outcome", async () => {
    const db: PlatformSqlExecutor = {
      async query<Row>() {
        return { rows: [{ outcome: "unexpected" } as Row] };
      },
    };
    const repository = new CloudSqlWaitlistRepository(db);

    await expect(repository.join(command)).rejects.toMatchObject({
      name: "WaitlistRepositoryError",
      code: "CLOUD_SQL_INVALID_OUTCOME",
    });
  });
});

describe("platformWaitlistRepository", () => {
  function stageCloudSqlEnvironment() {
    vi.stubEnv("ACCQUI_WAITLIST_REPOSITORY_MODE", "cloud-sql");
    vi.stubEnv("ACCQUI_DEPLOYMENT_ENVIRONMENT", "staging");
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "accqui-rewards-production");
    vi.stubEnv(
      "ACCQUI_PLATFORM_SQL_INSTANCE",
      "accqui-rewards-production:europe-west2:accqui-platform-staging",
    );
    vi.stubEnv(
      "ACCQUI_PLATFORM_SQL_USER",
      "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    );
  }

  it("refuses Cloud SQL when the separate write gate is closed", () => {
    stageCloudSqlEnvironment();
    vi.stubEnv("ACCQUI_WAITLIST_CLOUDSQL_WRITES_ENABLED", "false");

    expect(() => platformWaitlistRepository()).toThrowError(
      expect.objectContaining({ code: "CLOUD_SQL_WAITLIST_NOT_STAGING" }),
    );
  });

  it("constructs the adapter only for the exact gated staging identity", () => {
    stageCloudSqlEnvironment();
    vi.stubEnv("ACCQUI_WAITLIST_CLOUDSQL_WRITES_ENABLED", "true");

    expect(platformWaitlistRepository()).toBeInstanceOf(
      CloudSqlWaitlistRepository,
    );
  });

  it("fails closed for an unknown repository mode", () => {
    vi.stubEnv("ACCQUI_WAITLIST_REPOSITORY_MODE", "dual-write");

    expect(() => platformWaitlistRepository()).toThrowError(
      expect.objectContaining({ code: "WAITLIST_REPOSITORY_MODE_INVALID" }),
    );
  });
});
