import { describe, expect, it, vi } from "vitest";
import type { QueryResultRow } from "pg";
import {
  CloudSqlAuthorisationContext,
  PLATFORM_ASSERT_RUNTIME_ROLE_SQL,
  PLATFORM_BEGIN_TRANSACTION_SQL,
  PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL,
  PLATFORM_COMMIT_TRANSACTION_SQL,
  PLATFORM_RESET_CURRENT_USER_SQL,
  PLATFORM_ROLLBACK_TRANSACTION_SQL,
  PLATFORM_SET_CURRENT_USER_SQL,
  PLATFORM_SET_TRANSACTION_LIMITS_SQL,
  PLATFORM_TRANSACTION_TIMEOUTS,
  PLATFORM_VERIFY_CURRENT_USER_SQL,
  requireVerifiedPlatformUserId,
  type PlatformTransactionClient,
  type PlatformTransactionPool,
} from "@/lib/platform/authorisation-context";

const USER_ID = "11111111-1111-4111-8111-111111111111";

type QueryCall = {
  text: string;
  values: readonly unknown[];
};

type FakeOptions = {
  roleIsNonOwner?: boolean;
  verifiedUserId?: string | null;
  clearedUserId?: string | null;
  failOn?: string;
};

function fakePool(options: FakeOptions = {}) {
  const calls: QueryCall[] = [];
  const releases: Array<Error | undefined> = [];
  let connectCount = 0;

  const client: PlatformTransactionClient = {
    async query<Row extends QueryResultRow>(
      text: string,
      values: readonly unknown[],
    ) {
      calls.push({ text, values });
      if (text === options.failOn) throw new Error("provider detail");
      if (text === PLATFORM_ASSERT_RUNTIME_ROLE_SQL) {
        return {
          rows: [{
            role_name: "accqui-platform-runtime-stg",
            role_is_non_owner: options.roleIsNonOwner ?? true,
          } as unknown as Row],
        };
      }
      if (text === PLATFORM_VERIFY_CURRENT_USER_SQL) {
        return {
          rows: [{
            current_user_id:
              "verifiedUserId" in options
                ? options.verifiedUserId
                : USER_ID,
          } as unknown as Row],
        };
      }
      if (text === PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL) {
        return {
          rows: [{
            current_user_id: options.clearedUserId ?? null,
          } as unknown as Row],
        };
      }
      if (text === "SELECT title FROM public.private_items WHERE owner_id = $1") {
        return { rows: [{ title: "Private item" } as unknown as Row] };
      }
      return { rows: [] };
    },
    release(error?: Error) {
      releases.push(error);
    },
  };

  const pool: PlatformTransactionPool = {
    async connect() {
      connectCount += 1;
      return client;
    },
  };

  return { pool, calls, releases, connectCount: () => connectCount };
}

describe("requireVerifiedPlatformUserId", () => {
  it("normalises a canonical non-nil UUID", () => {
    expect(
      requireVerifiedPlatformUserId({ userId: USER_ID.toUpperCase() }),
    ).toBe(USER_ID);
  });

  it.each([
    "",
    "not-a-uuid",
    "00000000-0000-0000-0000-000000000000",
    "11111111-1111-0111-8111-111111111111",
    "11111111-1111-4111-7111-111111111111",
  ])("rejects an absent or invalid verified UID: %s", (userId) => {
    expect(() => requireVerifiedPlatformUserId({ userId })).toThrowError(
      expect.objectContaining({ code: "PLATFORM_IDENTITY_INVALID" }),
    );
  });
});

describe("CloudSqlAuthorisationContext", () => {
  it("sets bounded local context, runs parameterised work and clears the client", async () => {
    const fake = fakePool();
    const context = new CloudSqlAuthorisationContext(fake.pool);

    await expect(
      context.withVerifiedIdentity({ userId: USER_ID }, async (transaction) => {
        expect(transaction.userId).toBe(USER_ID);
        return transaction.query<{ title: string }>(
          "SELECT title FROM public.private_items WHERE owner_id = $1",
          [USER_ID],
        );
      }),
    ).resolves.toEqual({ rows: [{ title: "Private item" }] });

    expect(fake.calls).toEqual([
      { text: PLATFORM_BEGIN_TRANSACTION_SQL, values: [] },
      {
        text: PLATFORM_SET_TRANSACTION_LIMITS_SQL,
        values: [
          PLATFORM_TRANSACTION_TIMEOUTS.statement,
          PLATFORM_TRANSACTION_TIMEOUTS.lock,
          PLATFORM_TRANSACTION_TIMEOUTS.idleInTransaction,
          PLATFORM_TRANSACTION_TIMEOUTS.transaction,
        ],
      },
      { text: PLATFORM_ASSERT_RUNTIME_ROLE_SQL, values: [] },
      { text: PLATFORM_SET_CURRENT_USER_SQL, values: [USER_ID] },
      { text: PLATFORM_VERIFY_CURRENT_USER_SQL, values: [] },
      {
        text: "SELECT title FROM public.private_items WHERE owner_id = $1",
        values: [USER_ID],
      },
      { text: PLATFORM_COMMIT_TRANSACTION_SQL, values: [] },
      { text: PLATFORM_RESET_CURRENT_USER_SQL, values: [] },
      { text: PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL, values: [] },
    ]);
    expect(PLATFORM_SET_CURRENT_USER_SQL).not.toContain(USER_ID);
    expect(fake.releases).toEqual([undefined]);
  });

  it("rejects invalid identity before acquiring a database connection", async () => {
    const fake = fakePool();
    const operation = vi.fn();

    await expect(
      new CloudSqlAuthorisationContext(fake.pool).withVerifiedIdentity(
        { userId: "browser-controlled-value" },
        operation,
      ),
    ).rejects.toMatchObject({ code: "PLATFORM_IDENTITY_INVALID" });
    expect(fake.connectCount()).toBe(0);
    expect(operation).not.toHaveBeenCalled();
  });

  it("rolls back before work when the connected role is privileged or an owner", async () => {
    const fake = fakePool({ roleIsNonOwner: false });
    const operation = vi.fn();

    await expect(
      new CloudSqlAuthorisationContext(fake.pool).withVerifiedIdentity(
        { userId: USER_ID },
        operation,
      ),
    ).rejects.toMatchObject({ code: "PLATFORM_TRANSACTION_ROLE_UNSAFE" });
    expect(operation).not.toHaveBeenCalled();
    expect(fake.calls.map((call) => call.text)).toEqual([
      PLATFORM_BEGIN_TRANSACTION_SQL,
      PLATFORM_SET_TRANSACTION_LIMITS_SQL,
      PLATFORM_ASSERT_RUNTIME_ROLE_SQL,
      PLATFORM_ROLLBACK_TRANSACTION_SQL,
      PLATFORM_RESET_CURRENT_USER_SQL,
      PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL,
    ]);
    expect(fake.releases).toEqual([undefined]);
  });

  it("fails closed when PostgreSQL does not confirm the exact verified UID", async () => {
    const fake = fakePool({
      verifiedUserId: "22222222-2222-4222-8222-222222222222",
    });
    const operation = vi.fn();

    await expect(
      new CloudSqlAuthorisationContext(fake.pool).withVerifiedIdentity(
        { userId: USER_ID },
        operation,
      ),
    ).rejects.toMatchObject({
      code: "PLATFORM_IDENTITY_CONTEXT_REJECTED",
    });
    expect(operation).not.toHaveBeenCalled();
    expect(fake.calls.map((call) => call.text)).toContain(
      PLATFORM_ROLLBACK_TRANSACTION_SQL,
    );
  });

  it("rolls back and clears context when repository work fails", async () => {
    const fake = fakePool();

    await expect(
      new CloudSqlAuthorisationContext(fake.pool).withVerifiedIdentity(
        { userId: USER_ID },
        async () => {
          throw new Error("domain detail");
        },
      ),
    ).rejects.toMatchObject({ code: "PLATFORM_TRANSACTION_FAILED" });
    expect(fake.calls.map((call) => call.text)).toContain(
      PLATFORM_ROLLBACK_TRANSACTION_SQL,
    );
    expect(fake.calls.map((call) => call.text)).not.toContain(
      PLATFORM_COMMIT_TRANSACTION_SQL,
    );
    expect(fake.releases).toEqual([undefined]);
  });

  it("discards a pooled client when identity context survives cleanup", async () => {
    const fake = fakePool({ clearedUserId: USER_ID });

    await expect(
      new CloudSqlAuthorisationContext(fake.pool).withVerifiedIdentity(
        { userId: USER_ID },
        async () => "result",
      ),
    ).rejects.toMatchObject({ code: "PLATFORM_IDENTITY_CONTEXT_LEAK" });
    expect(fake.releases).toHaveLength(1);
    expect(fake.releases[0]).toBeInstanceOf(Error);
  });

  it("discards a pooled client when rollback itself fails", async () => {
    const fake = fakePool({ failOn: PLATFORM_ROLLBACK_TRANSACTION_SQL });

    await expect(
      new CloudSqlAuthorisationContext(fake.pool).withVerifiedIdentity(
        { userId: USER_ID },
        async () => {
          throw new Error("operation failed");
        },
      ),
    ).rejects.toMatchObject({
      code: "PLATFORM_TRANSACTION_ROLLBACK_FAILED",
    });
    expect(fake.releases).toHaveLength(1);
    expect(fake.releases[0]).toBeInstanceOf(Error);
    expect(fake.calls.map((call) => call.text)).not.toContain(
      PLATFORM_RESET_CURRENT_USER_SQL,
    );
  });
});
