import { describe, expect, it } from "vitest";
import type { QueryResultRow } from "pg";
import {
  PLATFORM_ASSERT_RUNTIME_ROLE_SQL,
  PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL,
  PLATFORM_VERIFY_CURRENT_USER_SQL,
  type PlatformTransactionClient,
  type PlatformTransactionPool,
} from "@/lib/platform/authorisation-context";
import { cloudSqlPlatformRepository } from "@/lib/platform/platform-repository";

const USER_ID = "22222222-2222-4222-8222-222222222222";

describe("CloudSqlPlatformRepository", () => {
  it("exposes only the verified actor and transaction-scoped query seam", async () => {
    let released = false;
    const client: PlatformTransactionClient = {
      async query<Row extends QueryResultRow>(
        text: string,
        values: readonly unknown[],
      ) {
        if (text === PLATFORM_ASSERT_RUNTIME_ROLE_SQL) {
          return {
            rows: [{
              role_name: "accqui-platform-runtime-stg",
              role_is_non_owner: true,
            } as unknown as Row],
          };
        }
        if (text === PLATFORM_VERIFY_CURRENT_USER_SQL) {
          return {
            rows: [{ current_user_id: USER_ID } as unknown as Row],
          };
        }
        if (text === PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL) {
          return {
            rows: [{ current_user_id: null } as unknown as Row],
          };
        }
        if (text === "SELECT value FROM public.profile_values WHERE user_id = $1") {
          expect(values).toEqual([USER_ID]);
          return { rows: [{ value: "London" } as unknown as Row] };
        }
        return { rows: [] };
      },
      release() {
        released = true;
      },
    };
    const pool: PlatformTransactionPool = {
      async connect() {
        return client;
      },
    };

    await expect(
      cloudSqlPlatformRepository(pool).withActor(
        { userId: USER_ID },
        async (session) => {
          expect(session.actorId).toBe(USER_ID);
          expect("release" in session).toBe(false);
          return session.query<{ value: string }>(
            "SELECT value FROM public.profile_values WHERE user_id = $1",
            [session.actorId],
          );
        },
      ),
    ).resolves.toEqual({ rows: [{ value: "London" }] });
    expect(released).toBe(true);
  });
});
