const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const PLATFORM_WRITE_FREEZE_ENV = "ACCQUI_PLATFORM_WRITES_FROZEN";

export type PlatformWriteFreezeInput = {
  enabled: boolean;
  method: string;
  pathname: string;
};

export type PlatformWriteFreezeDecision =
  | { blocked: false }
  | { blocked: true; reason: "PLATFORM_MAINTENANCE" };

/**
 * Fail closed for every mutating website request during the final migration
 * window. The health endpoint remains available because its GET/HEAD requests
 * are already safe. Rewards balances and financial operations run in the
 * separate Rewards service and are not routed through this website proxy.
 */
export function platformWriteFreezeDecision({
  enabled,
  method,
  pathname,
}: PlatformWriteFreezeInput): PlatformWriteFreezeDecision {
  if (!enabled || SAFE_METHODS.has(method.toUpperCase())) {
    return { blocked: false };
  }

  // Next.js can issue framework-internal POSTs under static asset paths. They
  // must not bypass a migration freeze merely because the pathname is hidden.
  void pathname;
  return { blocked: true, reason: "PLATFORM_MAINTENANCE" };
}

export function platformWritesFrozen(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env[PLATFORM_WRITE_FREEZE_ENV]?.trim().toLowerCase() === "true";
}
