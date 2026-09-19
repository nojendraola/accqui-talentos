import "server-only";

import type { QueryResultRow } from "pg";
import type {
  PlatformSqlExecutor,
  PlatformSqlResult,
} from "@/lib/platform/cloud-sql";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export const PLATFORM_TRANSACTION_TIMEOUTS = Object.freeze({
  statement: "5000ms",
  lock: "2000ms",
  idleInTransaction: "5000ms",
  transaction: "7000ms",
});

export const PLATFORM_BEGIN_TRANSACTION_SQL = "BEGIN";
export const PLATFORM_COMMIT_TRANSACTION_SQL = "COMMIT";
export const PLATFORM_ROLLBACK_TRANSACTION_SQL = "ROLLBACK";

export const PLATFORM_SET_TRANSACTION_LIMITS_SQL = `
SELECT
  set_config('statement_timeout', $1::text, true) AS statement_timeout,
  set_config('lock_timeout', $2::text, true) AS lock_timeout,
  set_config('idle_in_transaction_session_timeout', $3::text, true)
    AS idle_in_transaction_session_timeout,
  set_config('transaction_timeout', $4::text, true) AS transaction_timeout;
`;

export const PLATFORM_ASSERT_RUNTIME_ROLE_SQL = `
SELECT
  current_user::text AS role_name,
  (
    NOT runtime_role.rolsuper
    AND NOT runtime_role.rolbypassrls
    AND NOT runtime_role.rolcreatedb
    AND NOT runtime_role.rolcreaterole
    AND NOT runtime_role.rolreplication
    AND NOT pg_catalog.pg_has_role(
      current_user,
      database.datdba,
      'USAGE'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_namespace AS namespace
      WHERE pg_catalog.pg_has_role(
          current_user,
          namespace.nspowner,
          'USAGE'
        )
        AND namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
    )
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      INNER JOIN pg_catalog.pg_namespace AS namespace
        ON namespace.oid = relation.relnamespace
      WHERE pg_catalog.pg_has_role(
          current_user,
          relation.relowner,
          'USAGE'
        )
        AND namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
    )
    AND NOT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS routine
      INNER JOIN pg_catalog.pg_namespace AS namespace
        ON namespace.oid = routine.pronamespace
      WHERE pg_catalog.pg_has_role(
          current_user,
          routine.proowner,
          'USAGE'
        )
        AND namespace.nspname IN ('public', 'app_identity', 'accqui_runtime')
    )
    AND NOT pg_catalog.has_schema_privilege(
      current_user,
      'public',
      'CREATE'
    )
    AND NOT pg_catalog.has_schema_privilege(
      current_user,
      'app_identity',
      'CREATE'
    )
  ) AS role_is_non_owner
FROM pg_catalog.pg_roles AS runtime_role
INNER JOIN pg_catalog.pg_database AS database
  ON database.datname = current_database()
WHERE runtime_role.rolname = current_user;
`;

export const PLATFORM_SET_CURRENT_USER_SQL = `
SELECT set_config('app.current_user_id', $1::text, true) AS current_user_id;
`;

export const PLATFORM_VERIFY_CURRENT_USER_SQL = `
SELECT app_identity.current_user_id()::text AS current_user_id;
`;

export const PLATFORM_RESET_CURRENT_USER_SQL = "RESET app.current_user_id";

export const PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL = `
SELECT NULLIF(
  pg_catalog.current_setting('app.current_user_id', true),
  ''
) AS current_user_id;
`;

declare const verifiedPlatformUserIdBrand: unique symbol;

export type VerifiedPlatformUserId = string & {
  readonly [verifiedPlatformUserIdBrand]: true;
};

export type VerifiedPlatformIdentity = Readonly<{
  /** UID obtained only after server-side token/session verification. */
  userId: string;
}>;

export type PlatformAuthorisationErrorCode =
  | "PLATFORM_IDENTITY_INVALID"
  | "PLATFORM_TRANSACTION_ROLE_UNSAFE"
  | "PLATFORM_IDENTITY_CONTEXT_REJECTED"
  | "PLATFORM_TRANSACTION_FAILED"
  | "PLATFORM_TRANSACTION_ROLLBACK_FAILED"
  | "PLATFORM_IDENTITY_CONTEXT_LEAK";

export class PlatformAuthorisationError extends Error {
  constructor(
    readonly code: PlatformAuthorisationErrorCode,
    cause?: unknown,
  ) {
    super("The platform database authorisation boundary refused the operation.", {
      cause,
    });
    this.name = "PlatformAuthorisationError";
  }
}

export interface PlatformTransactionClient extends PlatformSqlExecutor {
  /** Passing an error instructs node-postgres pools to discard the client. */
  release(error?: Error): void;
}

export interface PlatformTransactionPool {
  connect(): Promise<PlatformTransactionClient>;
}

export interface AuthorisedPlatformTransaction extends PlatformSqlExecutor {
  readonly userId: VerifiedPlatformUserId;
}

type RuntimeRoleRow = {
  role_name: string;
  role_is_non_owner: boolean;
};

type CurrentUserRow = {
  current_user_id: string | null;
};

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error("Unknown platform database error");
}

export function requireVerifiedPlatformUserId(
  identity: VerifiedPlatformIdentity,
): VerifiedPlatformUserId {
  const userId = identity.userId.trim().toLowerCase();
  if (!UUID_PATTERN.test(userId) || userId === NIL_UUID) {
    throw new PlatformAuthorisationError("PLATFORM_IDENTITY_INVALID");
  }
  return userId as VerifiedPlatformUserId;
}

async function query<Row extends QueryResultRow>(
  client: PlatformTransactionClient,
  text: string,
  values: readonly unknown[] = [],
): Promise<PlatformSqlResult<Row>> {
  return client.query<Row>(text, values);
}

/**
 * Runs one bounded unit of repository work with a verified UID installed only
 * for the lifetime of a single PostgreSQL transaction.
 *
 * The callback must contain database work only. Network calls and other slow
 * operations belong before or after this boundary so locks remain short.
 */
export class CloudSqlAuthorisationContext {
  constructor(private readonly pool: PlatformTransactionPool) {}

  async withVerifiedIdentity<Result>(
    identity: VerifiedPlatformIdentity,
    operation: (transaction: AuthorisedPlatformTransaction) => Promise<Result>,
  ): Promise<Result> {
    const userId = requireVerifiedPlatformUserId(identity);
    const client = await this.pool.connect();
    let transactionOpen = false;
    let result: Result | undefined;
    let operationError: unknown;
    let releaseError: Error | undefined;

    try {
      await query(client, PLATFORM_BEGIN_TRANSACTION_SQL);
      transactionOpen = true;

      await query(client, PLATFORM_SET_TRANSACTION_LIMITS_SQL, [
        PLATFORM_TRANSACTION_TIMEOUTS.statement,
        PLATFORM_TRANSACTION_TIMEOUTS.lock,
        PLATFORM_TRANSACTION_TIMEOUTS.idleInTransaction,
        PLATFORM_TRANSACTION_TIMEOUTS.transaction,
      ]);

      const { rows: roleRows } = await query<RuntimeRoleRow>(
        client,
        PLATFORM_ASSERT_RUNTIME_ROLE_SQL,
      );
      if (
        roleRows.length !== 1 ||
        typeof roleRows[0]?.role_name !== "string" ||
        roleRows[0].role_is_non_owner !== true
      ) {
        throw new PlatformAuthorisationError(
          "PLATFORM_TRANSACTION_ROLE_UNSAFE",
        );
      }

      await query(client, PLATFORM_SET_CURRENT_USER_SQL, [userId]);
      const { rows: identityRows } = await query<CurrentUserRow>(
        client,
        PLATFORM_VERIFY_CURRENT_USER_SQL,
      );
      if (
        identityRows.length !== 1 ||
        identityRows[0]?.current_user_id !== userId
      ) {
        throw new PlatformAuthorisationError(
          "PLATFORM_IDENTITY_CONTEXT_REJECTED",
        );
      }

      const transaction: AuthorisedPlatformTransaction = {
        userId,
        query: <Row extends QueryResultRow>(
          text: string,
          values: readonly unknown[],
        ) => client.query<Row>(text, values),
      };
      result = await operation(transaction);

      await query(client, PLATFORM_COMMIT_TRANSACTION_SQL);
      transactionOpen = false;
    } catch (error) {
      operationError = error;
      if (transactionOpen) {
        try {
          await query(client, PLATFORM_ROLLBACK_TRANSACTION_SQL);
          transactionOpen = false;
        } catch (rollbackError) {
          releaseError = asError(rollbackError);
          operationError = new PlatformAuthorisationError(
            "PLATFORM_TRANSACTION_ROLLBACK_FAILED",
            rollbackError,
          );
        }
      }
    }

    if (!transactionOpen && !releaseError) {
      try {
        await query(client, PLATFORM_RESET_CURRENT_USER_SQL);
        const { rows } = await query<CurrentUserRow>(
          client,
          PLATFORM_CHECK_CURRENT_USER_CLEARED_SQL,
        );
        if (rows.length !== 1 || rows[0]?.current_user_id !== null) {
          throw new PlatformAuthorisationError(
            "PLATFORM_IDENTITY_CONTEXT_LEAK",
          );
        }
      } catch (cleanupError) {
        releaseError = asError(cleanupError);
        if (!operationError) {
          operationError =
            cleanupError instanceof PlatformAuthorisationError
              ? cleanupError
              : new PlatformAuthorisationError(
                  "PLATFORM_IDENTITY_CONTEXT_LEAK",
                  cleanupError,
                );
        }
      }
    }

    client.release(releaseError);

    if (operationError) {
      if (operationError instanceof PlatformAuthorisationError) {
        throw operationError;
      }
      throw new PlatformAuthorisationError(
        "PLATFORM_TRANSACTION_FAILED",
        operationError,
      );
    }
    return result as Result;
  }
}
