import "server-only";

import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from "@google-cloud/cloud-sql-connector";
import pg from "pg";
import {
  cloudSqlPlatformRepository,
  type PlatformRepository,
} from "@/lib/platform/platform-repository";
import type { PlatformTransactionPool } from "@/lib/platform/authorisation-context";

let poolPromise: Promise<PlatformTransactionPool> | undefined;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required community database setting: ${name}`);
  return value;
}

function iamDatabaseUser(value: string): string {
  return value.replace(/\.gserviceaccount\.com$/u, "");
}

async function createPool(): Promise<PlatformTransactionPool> {
  const connector = new Connector();
  try {
    const options = await connector.getOptions({
      instanceConnectionName: required("ACCQUI_PLATFORM_SQL_INSTANCE"),
      ipType: IpAddressTypes.PRIVATE,
      authType: AuthTypes.IAM,
    });
    const pool = new pg.Pool({
      ...options,
      user: iamDatabaseUser(required("ACCQUI_PLATFORM_SQL_USER")),
      database: required("ACCQUI_PLATFORM_SQL_DATABASE"),
      max: 5,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 60_000,
      query_timeout: 7_000,
      statement_timeout: 5_000,
      lock_timeout: 2_000,
      application_name: "accqui-community-shadow",
    });
    pool.on("error", (error) => {
      console.error("[community-db] idle client error", {
        code:
          typeof error === "object" && error && "code" in error
            ? String(error.code)
            : "unknown",
      });
    });
    // Retain the connector for the lifetime of the pool. Its background socket
    // refresh is part of the pool's authentication path even though callers
    // only receive the narrow `connect` capability.
    return {
      connect: () => pool.connect(),
      connector,
      pool,
    } as PlatformTransactionPool & { connector: Connector; pool: pg.Pool };
  } catch (error) {
    connector.close();
    throw error;
  }
}

async function getPool(): Promise<PlatformTransactionPool> {
  poolPromise ??= createPool().catch((error) => {
    poolPromise = undefined;
    throw error;
  });
  return poolPromise;
}

/**
 * Community-only entry point into the shared transaction-scoped actor
 * boundary. The returned repository exposes no pool or release method.
 */
export function communityCloudSqlPlatformRepository(): PlatformRepository {
  return {
    async withActor(identity, operation) {
      const pool = await getPool();
      return cloudSqlPlatformRepository(pool).withActor(identity, operation);
    },
  };
}
