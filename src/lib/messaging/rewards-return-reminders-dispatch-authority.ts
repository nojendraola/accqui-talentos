import "server-only";

import { z } from "zod";
import type { ClaimedOutboxRow } from "./contract";
import type { MarketingEnvironment } from "./marketing-contract";
import { marketingEmail } from "./marketing-contract";
import { resolveMessagingStore } from "./selector";
import { platformCloudSqlExecutor, type PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import { campaignDraft, requireRewardsCampaignConfiguration } from "@/lib/email/rewards-promotional-template";
import { parseReturnReminderSelection, planReturnReminder, type ReturnReminderSelection } from "./rewards-return-reminders";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const uuid = z.string().uuid();
const binding = z.object({ status: z.literal("reminder"), key: digest, fingerprint: digest,
  memberId: uuid, contactDigest: digest, expiresAt: z.string(), selection: z.unknown() }).strict();
const inspection = z.discriminatedUnion("status", [binding,
  z.object({ status: z.literal("not_reminder") }).strict(),
  z.object({ status: z.literal("refused") }).strict()]);
export type ReturnReminderDispatchCode = "reminder_dispatch_unavailable" | "reminder_dispatch_mismatch"
  | "reminder_dispatch_disabled" | "reminder_reconciliation_required";
type Refusal = { allowed: false; code: ReturnReminderDispatchCode };
export type ReturnReminderDispatchValidation = Refusal | { allowed: true; finish: () => Refusal | { allowed: true } };
export type ReturnReminderDispatchInspector = (row: ClaimedOutboxRow) => Promise<unknown>;
const denied = (code: ReturnReminderDispatchCode): Refusal => ({ allowed: false, code });

/** Exact selected GCP executor only; lookup never grants dispatch authority.
 * SQL distinguishes reminders by durable batch, even if queue vars are stripped.
 * No migration/selector override, stored consent lease or provider request. */
export function createReturnReminderDispatchInspector(dependencies: {
  environment?: () => MarketingEnvironment; db?: PlatformSqlExecutor;
} = {}): ReturnReminderDispatchInspector {
  return async row => {
    try {
      const env = (dependencies.environment ?? (() => process.env))();
      if (resolveMessagingStore(env) !== "cloud-sql") throw new Error();
      const result = await (dependencies.db ?? platformCloudSqlExecutor()).query<{ result: unknown }>(
        "SELECT accqui_runtime.messaging_return_reminder_dispatch_context($1::text,$2::uuid,$3::text,$4::jsonb) AS result",
        [row.id, row.entityId, row.toEmail, JSON.stringify(row.vars)]);
      if (result.rows.length !== 1) throw new Error();
      return inspection.parse(result.rows[0]!.result);
    } catch { throw new Error("Return reminder dispatch authority unavailable."); }
  };
}

/** Called from the existing dispatch, render and retry checks. Parent supplies
 * a fresh authorized exact-source reader; absence refuses every bound reminder.
 * Selection comes from protected SQL, never from a request or queued grant.
 * finish is a synchronous expiry/freshness/configuration check after other awaits.
 * Cross-service revocation is still not an atomic distributed transaction. */
export function createReturnReminderDispatchCheck(dependencies: {
  environment?: () => MarketingEnvironment; now?: () => Date;
  inspect?: ReturnReminderDispatchInspector;
  readCurrent?: (selection: ReturnReminderSelection) => Promise<unknown>;
} = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  const inspect = dependencies.inspect ?? createReturnReminderDispatchInspector({ environment });
  const now = dependencies.now ?? (() => new Date());
  return async (row: ClaimedOutboxRow): Promise<ReturnReminderDispatchValidation> => {
    try {
      // Preview/admission never relies on a dispatch permission lease. Only the
      // actual server producer can use these internal sentinels, with no marker.
      if (["campaign-preview"].includes(row.id) || /^[0-9a-f]{64}$/.test(row.id)) {
        if (row.vars && typeof row.vars === "object" && Object.hasOwn(row.vars, "returnReminderKey")) {
          return denied("reminder_dispatch_mismatch");
        }
        return { allowed: true, finish: () => ({ allowed: true }) };
      }
      const stored = inspection.parse(await inspect(row));
      if (stored.status === "refused") return denied("reminder_reconciliation_required");
      if (stored.status === "not_reminder") return { allowed: true, finish: () => ({ allowed: true }) };
      function gate() {
        const env = environment();
        if (env.REWARDS_RETURN_REMINDERS_ENABLED !== "true") throw new Error();
        requireRewardsCampaignConfiguration(env, true);
      }
      try { gate(); } catch { return denied("reminder_dispatch_disabled"); }
      const snapshot = await dependencies.readCurrent?.(parseReturnReminderSelection(stored.selection));
      if (!snapshot) return denied("reminder_dispatch_unavailable");
      const finish = (): Refusal | { allowed: true } => {
        try {
          gate();
          const plan = planReturnReminder(stored.selection, snapshot, now(), "dispatch");
          if (plan.key !== stored.key || plan.fingerprint !== stored.fingerprint
            || plan.selection.recipient.memberId !== stored.memberId || row.entityType !== "rewards_member"
            || row.entityId !== stored.memberId || plan.contactDigest !== stored.contactDigest
            || marketingEmail(row.toEmail) !== plan.snapshot.recipient.email
            || Date.parse(stored.expiresAt) !== Date.parse(plan.expiresAt)
            || JSON.stringify(campaignDraft((row.vars as Record<string, unknown>)?.draft)) !== JSON.stringify(plan.snapshot.campaign.draft)) {
            return denied("reminder_dispatch_mismatch");
          }
          return { allowed: true };
        } catch { return denied("reminder_dispatch_mismatch"); }
      };
      const current = finish();
      if (!current.allowed) return current;
      // Source read may await another service. Re-read durable cancellation,
      // expiry, exact vars and status after it; no positive result is cached.
      const final = inspection.parse(await inspect(row));
      if (JSON.stringify(final) !== JSON.stringify(stored)) return denied("reminder_reconciliation_required");
      return { allowed: true, finish };
    } catch { return denied("reminder_dispatch_unavailable"); }
  };
}
