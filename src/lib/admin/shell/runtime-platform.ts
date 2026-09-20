import "server-only";

import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from "@google-cloud/cloud-sql-connector";
import pg from "pg";
import type { PlatformTransactionPool } from "@/lib/platform/authorisation-context";
import {
  cloudSqlPlatformRepository,
  type PlatformRepository,
} from "@/lib/platform/platform-repository";

type RuntimePool = Readonly<{ connector: Connector; pool: pg.Pool }>;

let runtimePool: Promise<RuntimePool> | undefined;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required admin shell database setting: ${name}`);
  }
  return value;
}

function iamDatabaseUser(value: string): string {
  return value.replace(/\.gserviceaccount\.com$/u, "");
}

async function createRuntimePool(): Promise<RuntimePool> {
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
      application_name: "accqui-admin-shell-read",
    });
    pool.on("error", (error) => {
      console.error("[admin-shell-db] idle client error", {
        code:
          typeof error === "object" && error && "code" in error
            ? String(error.code)
            : "unknown",
      });
    });
    return { connector, pool };
  } catch (error) {
    connector.close();
    throw error;
  }
}

async function pool(): Promise<RuntimePool> {
  runtimePool ??= createRuntimePool().catch((error) => {
    runtimePool = undefined;
    throw error;
  });
  return runtimePool;
}

const transactionPool: PlatformTransactionPool = {
  async connect() {
    return (await pool()).pool.connect();
  },
};

export function adminShellPlatformRepository(): PlatformRepository {
  return cloudSqlPlatformRepository(transactionPool);
}
