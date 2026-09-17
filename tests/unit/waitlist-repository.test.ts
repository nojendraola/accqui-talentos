import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  SupabaseWaitlistRepository,
  WaitlistRepositoryError,
  type WaitlistJoinCommand,
} from "@/lib/platform/waitlist-repository";
import type { Database } from "@/lib/supabase/types";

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
