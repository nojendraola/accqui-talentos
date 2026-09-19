import "server-only";

import type { QueryResultRow } from "pg";
import {
  CloudSqlAuthorisationContext,
  type AuthorisedPlatformTransaction,
  type PlatformTransactionPool,
  type VerifiedPlatformIdentity,
  type VerifiedPlatformUserId,
} from "@/lib/platform/authorisation-context";
import type {
  PlatformSqlExecutor,
  PlatformSqlResult,
} from "@/lib/platform/cloud-sql";

export interface PlatformRepositorySession extends PlatformSqlExecutor {
  /** Server-verified actor installed in PostgreSQL for this transaction. */
  readonly actorId: VerifiedPlatformUserId;
}

export interface PlatformRepository {
  withActor<Result>(
    identity: VerifiedPlatformIdentity,
    operation: (session: PlatformRepositorySession) => Promise<Result>,
  ): Promise<Result>;
}

/**
 * Provider-neutral repository entry point for authenticated platform domains.
 * It deliberately exposes neither a pool nor a client release method, so a
 * domain repository cannot retain a pooled connection beyond the callback.
 */
export class CloudSqlPlatformRepository implements PlatformRepository {
  constructor(private readonly authorisation: CloudSqlAuthorisationContext) {}

  withActor<Result>(
    identity: VerifiedPlatformIdentity,
    operation: (session: PlatformRepositorySession) => Promise<Result>,
  ): Promise<Result> {
    return this.authorisation.withVerifiedIdentity(
      identity,
      async (transaction: AuthorisedPlatformTransaction) => {
        const session: PlatformRepositorySession = {
          actorId: transaction.userId,
          query: <Row extends QueryResultRow>(
            text: string,
            values: readonly unknown[],
          ): Promise<PlatformSqlResult<Row>> =>
            transaction.query<Row>(text, values),
        };
        return operation(session);
      },
    );
  }
}

export function cloudSqlPlatformRepository(
  pool: PlatformTransactionPool,
): PlatformRepository {
  return new CloudSqlPlatformRepository(
    new CloudSqlAuthorisationContext(pool),
  );
}
