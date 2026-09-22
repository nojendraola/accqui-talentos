import "server-only";

import {
  AuthTypes,
  Connector,
  IpAddressTypes,
} from "@google-cloud/cloud-sql-connector";
import pg, { type QueryResultRow } from "pg";
import { canonicalInterviewCapabilityId } from "../domain/candidate-booking";
import { CandidateInterviewReadError } from "./candidate-read-contract";

export interface CandidateCapabilitySession {
  query<Row extends QueryResultRow>(
    text: string,
    values: readonly unknown[],
  ): Promise<{ rows: Row[] }>;
}

export interface CandidateCapabilityContext {
  withCapability<Result>(
    capability: string,
    operation: (session: CandidateCapabilitySession) => Promise<Result>,
  ): Promise<Result>;
}

export interface CandidateCapabilityClient extends CandidateCapabilitySession {
  release(error?: Error): void;
}

export interface CandidateCapabilityPool {
  connect(): Promise<CandidateCapabilityClient>;
}

export const CANDIDATE_READ_BEGIN_SQL = "BEGIN TRANSACTION READ ONLY";
export const CANDIDATE_READ_LIMITS_SQL = `
SELECT
  set_config('statement_timeout', $1::text, true),
  set_config('lock_timeout', $2::text, true),
  set_config('idle_in_transaction_session_timeout', $3::text, true);
`;
export const CANDIDATE_READ_ASSERT_ROLE_SQL = `
SELECT
  role.rolname::text AS role_name,
  (
    NOT role.rolsuper
    AND NOT role.rolbypassrls
    AND NOT role.rolcreatedb
    AND NOT role.rolcreaterole
    AND NOT role.rolreplication
    AND role.rolname::text IN (
      'accqui-platform-runtime-stg@accqui-rewards-production.iam',
      'accqui-platform-runtime-prod@accqui-rewards-production.iam'
    )
  ) AS role_is_safe
FROM pg_catalog.pg_roles AS role
WHERE role.rolname = current_user;
`;
export const CANDIDATE_READ_SET_CAPABILITY_SQL = `
SELECT set_config('accqui.candidate_booking_token', $1::text, true) AS installed;
`;
export const CANDIDATE_READ_VERIFY_CAPABILITY_SQL = `
SELECT app_identity.current_candidate_booking_token()::text AS capability;
`;
export const CANDIDATE_READ_COMMIT_SQL = "COMMIT";
export const CANDIDATE_READ_ROLLBACK_SQL = "ROLLBACK";
export const CANDIDATE_READ_CHECK_CLEARED_SQL = `
SELECT current_setting('accqui.candidate_booking_token', true) AS capability;
`;
export const CANDIDATE_READ_RESET_SQL = "RESET accqui.candidate_booking_token";

type RuntimeRoleRow = {
  role_name: string;
  role_is_safe: boolean;
};

type CapabilityRow = {
  capability: string | null;
};

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error("Unknown database failure");
}

export class CloudSqlCandidateCapabilityContext
implements CandidateCapabilityContext {
  constructor(private readonly pool: CandidateCapabilityPool) {}

  async withCapability<Result>(
    capabilityInput: string,
    operation: (session: CandidateCapabilitySession) => Promise<Result>,
  ): Promise<Result> {
    const capability = canonicalInterviewCapabilityId(capabilityInput);
    if (!capability) {
      throw new CandidateInterviewReadError("CANDIDATE_READ_CAPABILITY_INVALID");
    }

    const client = await this.pool.connect();
    let transactionOpen = false;
    let releaseError: Error | undefined;
    try {
      await client.query(CANDIDATE_READ_BEGIN_SQL, []);
      transactionOpen = true;
      await client.query(CANDIDATE_READ_LIMITS_SQL, ["5s", "2s", "7s"]);

      const { rows: roles } = await client.query<RuntimeRoleRow>(
        CANDIDATE_READ_ASSERT_ROLE_SQL,
        [],
      );
      if (roles.length !== 1 || roles[0]?.role_is_safe !== true) {
        throw new CandidateInterviewReadError(
          "CANDIDATE_READ_TRANSACTION_ROLE_UNSAFE",
        );
      }

      await client.query(CANDIDATE_READ_SET_CAPABILITY_SQL, [capability]);
      const { rows: capabilities } = await client.query<CapabilityRow>(
        CANDIDATE_READ_VERIFY_CAPABILITY_SQL,
        [],
      );
      if (
        capabilities.length !== 1 ||
        capabilities[0]?.capability !== capability
      ) {
        throw new CandidateInterviewReadError(
          "CANDIDATE_READ_CAPABILITY_CONTEXT_REJECTED",
        );
      }

      const result = await operation({
        query: <Row extends QueryResultRow>(
          text: string,
          values: readonly unknown[],
        ) => client.query<Row>(text, values),
      });
      await client.query(CANDIDATE_READ_COMMIT_SQL, []);
      transactionOpen = false;

      const { rows: cleared } = await client.query<CapabilityRow>(
        CANDIDATE_READ_CHECK_CLEARED_SQL,
        [],
      );
      const leaked = cleared[0]?.capability;
      if (cleared.length !== 1 || (leaked !== null && leaked !== "")) {
        await client.query(CANDIDATE_READ_RESET_SQL, []);
        throw new CandidateInterviewReadError(
          "CANDIDATE_READ_CAPABILITY_CONTEXT_LEAK",
        );
      }
      return result;
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query(CANDIDATE_READ_ROLLBACK_SQL, []);
          transactionOpen = false;
        } catch (rollbackError) {
          releaseError = asError(rollbackError);
        }
      }
      if (error instanceof CandidateInterviewReadError && !releaseError) {
        throw error;
      }
      throw new CandidateInterviewReadError(
        "CANDIDATE_READ_TRANSACTION_FAILED",
        releaseError ?? error,
      );
    } finally {
      client.release(releaseError);
    }
  }
}

type RuntimePool = {
  connector: Connector;
  pool: pg.Pool;
};

let runtimePool: Promise<RuntimePool> | undefined;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new CandidateInterviewReadError(
      "CANDIDATE_READ_CONFIGURATION_INVALID",
    );
  }
  return value;
}

function iamDatabaseUser(value: string): string {
  return value.replace(/\.gserviceaccount\.com$/u, "");
}

async function createRuntimePool(): Promise<RuntimePool> {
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
      max: 4,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 60_000,
      query_timeout: 7_000,
      statement_timeout: 5_000,
      lock_timeout: 2_000,
      application_name: "accqui-candidate-interview-shadow",
    });
    pool.on("error", (error) => {
      console.error(
        "[candidate-interview-shadow] idle client error",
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

async function pool(): Promise<RuntimePool> {
  runtimePool ??= createRuntimePool().catch((error) => {
    runtimePool = undefined;
    throw error;
  });
  return runtimePool;
}

const candidatePool: CandidateCapabilityPool = {
  async connect() {
    return (await pool()).pool.connect();
  },
};

export function candidateCapabilityContext(): CandidateCapabilityContext {
  return new CloudSqlCandidateCapabilityContext(candidatePool);
}
