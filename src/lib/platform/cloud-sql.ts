import "server-only";

import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from "@google-cloud/cloud-sql-connector";
import pg, { type QueryResultRow } from "pg";

export type PlatformSqlResult<Row extends QueryResultRow> = {
  rows: Row[];
};

export interface PlatformSqlExecutor {
  query<Row extends QueryResultRow>(
    text: string,
    values: readonly unknown[],
  ): Promise<PlatformSqlResult<Row>>;
}

type PlatformPool = {
  connector: Connector;
  pool: pg.Pool;
};

let platformPool: Promise<PlatformPool> | undefined;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required platform database setting: ${name}`);
  return value;
}

function iamDatabaseUser(value: string): string {
  return value.replace(/\.gserviceaccount\.com$/u, "");
}

async function createPlatformPool(): Promise<PlatformPool> {
  const connector = new Connector();
  try {
    const clientOptions = await connector.getOptions({
      instanceConnectionName: required("ACCQUI_PLATFORM_SQL_INSTANCE"),
      ipType: IpAddressTypes.PRIVATE,
      authType: AuthTypes.IAM,
    });
    const pool = new pg.Pool({
      ...clientOptions,
      user: iamDatabaseUser(required("ACCQUI_PLATFORM_SQL_USER")),
      database: required("ACCQUI_PLATFORM_SQL_DATABASE"),
      max: 5,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 60_000,
      query_timeout: 7_000,
      statement_timeout: 5_000,
      lock_timeout: 2_000,
      application_name: "accqui-platform-web",
    });
    pool.on("error", (error) => {
      console.error(
        "[platform-db] idle client error:",
        typeof error === "object" && error && "code" in error
          ? String(error.code)
          : "unknown",
      );
    });
    return { connector, pool };
  } catch (error) {
    connector.close();
    throw error;
  }
}

async function getPlatformPool(): Promise<PlatformPool> {
  platformPool ??= createPlatformPool().catch((error) => {
    platformPool = undefined;
    throw error;
  });
  return platformPool;
}

/**
 * Lazy, process-wide Cloud SQL executor. The connector uses Cloud Run ADC and
 * automatic IAM database authentication; no database password is accepted.
 */
export function platformCloudSqlExecutor(): PlatformSqlExecutor {
  return {
    async query<Row extends QueryResultRow>(text: string, values: readonly unknown[]) {
      const { pool } = await getPlatformPool();
      return pool.query<Row>(text, [...values]);
    },
  };
}
