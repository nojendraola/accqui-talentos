import "server-only";

import { z } from "zod";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import { requireRewardsCampaignConfiguration } from "@/lib/email/rewards-promotional-template";
import type { MarketingEnvironment } from "./marketing-contract";
import type { ReturnReminderRepository } from "./rewards-return-reminders";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const queued = z.object({ status: z.literal("queued"), batchId: uuid, count: z.literal(1) }).strict();
const claimResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("claimed"), token: uuid }).strict(), queued,
  z.object({ status: z.literal("busy") }).strict(), z.object({ status: z.literal("reconciliation_required") }).strict(),
  z.object({ status: z.literal("refused"), code: z.enum(["reminder_cap_reached", "reminder_claim_conflict",
    "reminder_cancelled", "reminder_revoked", "reminder_expired"]) }).strict(),
]);
const enqueueResult = z.discriminatedUnion("status", [queued,
  z.object({ status: z.literal("refused"), code: z.enum(["reminder_suppressed", "reminder_expired"]) }).strict()]);
const cleanup = z.object({ key: z.string().regex(/^[0-9a-f]{64}$/), token: uuid }).strict();
function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  try { return schema.parse(value); }
  catch { throw new Error("Return reminder persistence unavailable."); }
}

/** Parent supplies its already selected exact GCP executor. No connector,
 * credential, selector changes or direct-table access are introduced here. */
export class CloudSqlReturnReminderRepository implements ReturnReminderRepository {
  constructor(private readonly db: PlatformSqlExecutor, private readonly environment: () => MarketingEnvironment) {}
  private async execute(sql: string, values: readonly unknown[]) {
    try {
      const result = await this.db.query<{ result: unknown }>(sql, values);
      if (result.rows.length !== 1) throw new Error();
      return result.rows[0]!.result;
    } catch { throw new Error("Return reminder persistence unavailable."); }
  }
  private async call(sql: string, values: readonly unknown[]) {
    try {
      const env = this.environment();
      if (env.REWARDS_RETURN_REMINDERS_ENABLED !== "true") throw new Error();
      requireRewardsCampaignConfiguration(env, true);
      return await this.execute(sql, values);
    } catch { throw new Error("Return reminder persistence unavailable."); }
  }
  async claim(input: Parameters<ReturnReminderRepository["claim"]>[0]) {
    return checked(claimResult, await this.call(
      "SELECT accqui_runtime.messaging_return_reminder_claim($1::text,$2::text,$3::uuid,$4::text,$5::timestamptz,$6::jsonb) AS result",
      [input.key, input.fingerprint, input.memberId, input.contactDigest, input.expiresAt, JSON.stringify(input.limits)]));
  }
  async enqueue(input: Parameters<ReturnReminderRepository["enqueue"]>[0]) {
    // 006 pins the exact source selection atomically with existing enqueue.
    // No fallback to unbound 005 admission if this migration is unavailable.
    return checked(enqueueResult, await this.call(
      "SELECT accqui_runtime.messaging_return_reminder_enqueue($1::text,$2::uuid,$3::jsonb,$4::timestamptz,$5::jsonb) AS result",
      [input.key, input.token, JSON.stringify(input.args), input.scheduledFor, JSON.stringify(input.dispatchSelection ?? null)]));
  }
  async refuse(input: Parameters<ReturnReminderRepository["refuse"]>[0]) {
    // Withdrawal denies NEW admission, not definite no-enqueue cleanup. Only
    // this exact key/token transition is ungated: SQL requires status=claimed.
    // runDue never calls it after attempted/uncertain enqueue. No provider I/O.
    try {
      const exact = cleanup.parse(input);
      if (await this.execute("SELECT accqui_runtime.messaging_return_reminder_refuse($1::text,$2::uuid) AS result",
        [exact.key, exact.token]) !== true) throw new Error();
    } catch { throw new Error("Return reminder persistence unavailable."); }
  }
}
