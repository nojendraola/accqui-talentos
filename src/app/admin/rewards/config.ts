import "server-only";

export const REWARDS_SUPER_ADMIN_OPERATIONS_FLAG = "REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED";

export function isSuperAdminOperationsEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[REWARDS_SUPER_ADMIN_OPERATIONS_FLAG] === "true";
}
