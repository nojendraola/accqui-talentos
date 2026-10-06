import "server-only";

import { z } from "zod";
import { platformCloudSqlExecutor, type PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import { requireRewardsCampaignConfiguration } from "@/lib/email/rewards-promotional-template";
import { createRewardsCampaignContactReader } from "./rewards-campaign-admin";
import { createMarketingPermissionReader } from "./marketing-permission";
import { marketingSuppressionRepository } from "./marketing-suppression";
import { resolveMessagingStore } from "./selector";
import type { MarketingEnvironment, MarketingPermissionReader, MarketingSuppressionRepository } from "./marketing-contract";
import { parseReturnReminderSelection, planReturnReminder, type ReturnReminderSelection, type ReturnReminderSnapshot } from "./rewards-return-reminders";
import { createReturnReminderSourceReader, sourceRequest } from "./rewards-return-reminders-source-current";
import { createReturnReminderDispatchCheck } from "./rewards-return-reminders-dispatch-authority";

const approval = z.object({ reviewId: z.string().min(1).max(128), approvedBy: z.string().min(1).max(128),
  approvedAt: z.string().refine(value => Number.isFinite(Date.parse(value))), revokedAt: z.null(),
  version: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
const authoritySchema = z.object({ recipient: z.unknown(), source: z.unknown(), campaign: z.unknown(),
  sourceApproval: approval, campaignApproval: approval }).strict();
type Dependencies = {
  environment?: () => MarketingEnvironment; now?: () => Date; db?: PlatformSqlExecutor;
  sourceReader?: ReturnType<typeof createReturnReminderSourceReader>;
  contactReader?: ReturnType<typeof createRewardsCampaignContactReader>;
  permission?: MarketingPermissionReader; suppression?: () => MarketingSuppressionRepository;
};

/** Protected SQL selects ONLY independently recorded approved versions. Actual
 * source/account/offer eligibility comes from the existing private API domain;
 * contact comes from its exact-member, tenant-aware Identity Platform reader.
 * Fresh reads span every awaited permission/source/contact boundary. */
export function createCurrentReturnReminderAuthority(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  const now = dependencies.now ?? (() => new Date());
  const db = dependencies.db ?? platformCloudSqlExecutor();
  const contact = dependencies.contactReader ?? createRewardsCampaignContactReader({ environment });
  const source = dependencies.sourceReader ?? createReturnReminderSourceReader({ environment });
  const permission = dependencies.permission ?? createMarketingPermissionReader({ environment });
  function gate() {
    const env = environment();
    if (env.REWARDS_RETURN_REMINDERS_ENABLED !== "true" || env.REWARDS_RETURN_REMINDER_SOURCE_ENABLED !== "true" || env.GOOGLE_APPLICATION_CREDENTIALS
      || resolveMessagingStore(env) !== "cloud-sql") throw new Error();
    requireRewardsCampaignConfiguration(env, true);
    return env;
  }
  async function stored(selection: ReturnReminderSelection) {
    gate();
    const result = await db.query<{ result: unknown }>(
      "SELECT accqui_runtime.messaging_return_reminder_current_authority($1::jsonb) AS result", [JSON.stringify(selection)]);
    gate();
    if (result.rows.length !== 1 || !result.rows[0]?.result) throw new Error();
    const value = authoritySchema.parse(result.rows[0].result);
    if (value.sourceApproval.version !== selection.source.version || value.campaignApproval.version !== selection.campaignVersion
      || Date.parse(value.sourceApproval.approvedAt) > now().getTime() || Date.parse(value.campaignApproval.approvedAt) > now().getTime()) throw new Error();
    return value;
  }
  async function readCurrent(input: ReturnReminderSelection, phase: "admission" | "dispatch" = "dispatch"): Promise<ReturnReminderSnapshot | null> {
    try {
      const env = gate();
      const started = now();
      const selection = parseReturnReminderSelection(input);
      const initial = await stored(selection);
      const shell = { source: initial.source } as Pick<ReturnReminderSnapshot, "source">;
      const request = sourceRequest(selection, shell);
      const eligible = await source(request); gate();
      if (!eligible) return null;
      const recipient = await contact(selection.recipient); gate();
      const documentSet = env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256!;
      const grant = await permission({ entityType: "rewards_member", entityId: recipient.memberId, recipient: recipient.email, documentSet }); gate();
      if (grant.memberId !== recipient.memberId || grant.recipient !== recipient.email || grant.documentSet !== documentSet
        || grant.purpose !== "promotional_email" || grant.currentApprovedGrant !== true) return null;
      const suppression = (dependencies.suppression ?? (() => marketingSuppressionRepository(environment())))();
      const suppressed = await suppression.marketingSuppressionStatus(recipient.email); gate();
      if (suppressed.contractVersion !== 1 || suppressed.suppressed !== false) return null;
      const finalSource = await source(request); gate();
      if (!finalSource || JSON.stringify(finalSource) !== JSON.stringify(eligible)) return null;
      const finalContact = await contact(selection.recipient); gate();
      if (JSON.stringify(finalContact) !== JSON.stringify(recipient)) return null;
      const finalGrant = await permission({ entityType: "rewards_member", entityId: recipient.memberId, recipient: recipient.email, documentSet }); gate();
      if (JSON.stringify(finalGrant) !== JSON.stringify(grant)) return null;
      const finalSuppression = await suppression.marketingSuppressionStatus(recipient.email); gate();
      if (finalSuppression.contractVersion !== 1 || finalSuppression.suppressed !== false) return null;
      const final = await stored(selection);
      if (JSON.stringify(final) !== JSON.stringify(initial) || environment().REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256 !== documentSet) return null;
      const snapshot = { contractVersion: 1, asOf: started.toISOString(), memberStatus: eligible.memberStatus,
        recipient, source: final.source, offer: eligible.offer, campaign: final.campaign };
      return planReturnReminder(selection, snapshot, now(), phase).snapshot;
    } catch { return null; }
  }
  return {
    readCurrent,
    async selectDue(): Promise<ReturnReminderSelection[]> {
      gate();
      const selected: ReturnReminderSelection[] = [];
      const seen = new Set<string>();
      // Four bounded pages maximum. SQL persists issued candidates before any
      // I/O. Selection is not acknowledgement: null includes UNKNOWN, so neither
      // null nor a positive snapshot consumes pending work. Only a durable 005
      // claim checkpoints it; expiry/revocation cannot create resend authority.
      for (let page = 0; page < 4 && selected.length < 25; page++) {
        const result = await db.query<{ result: unknown }>(
          "SELECT accqui_runtime.messaging_return_reminder_audience_page($1::integer) AS result", [25 - selected.length]);
        gate();
        if (result.rows.length !== 1 || !Array.isArray(result.rows[0]?.result) || result.rows[0].result.length > 25 - selected.length) throw new Error();
        const candidates = result.rows[0].result.map(parseReturnReminderSelection);
        if (!candidates.length) break;
        for (const candidate of candidates) {
          const occurrence = JSON.stringify(candidate);
          if (seen.has(occurrence)) continue;
          seen.add(occurrence);
          if (await readCurrent(candidate, "admission")) selected.push(candidate);
          gate();
        }
      }
      return selected;
    },
    // Parent binds this exact check into the existing marketing dispatch. The
    // route itself queues only; no parallel provider/sender is introduced.
    dispatchCheck: createReturnReminderDispatchCheck({ environment, now, readCurrent }),
  };
}
