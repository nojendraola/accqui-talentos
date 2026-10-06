import "server-only";

import type { ClaimedOutboxRow } from "./contract";
import { REWARDS_POLICIES_REQUIRE_REVIEW } from "@/lib/legal/rewards-policies";
import { resolveMessagingStore } from "./selector";
import { marketingSuppressionRepository } from "./marketing-suppression";
import { readMarketingUnsubscribeToken } from "./marketing-unsubscribe";
import { createMarketingPermissionReader } from "./marketing-permission";
import { createReturnReminderDispatchCheck, type ReturnReminderDispatchCode } from "./rewards-return-reminders-dispatch-authority";
import { createCurrentReturnReminderAuthority } from "./rewards-return-reminders-authority-current";
import { marketingEmail, marketingSurface, messagingPurpose, type MarketingEnvironment, type MarketingPermissionReader, type MarketingSuppressionRepository } from "./marketing-contract";

export type MarketingDispatchDecision = { allowed: true } | { allowed: false; code:
  "marketing_configuration_unavailable" | "marketing_template_unreviewed" | "marketing_disabled"
  | "marketing_consent_unavailable" | "marketing_consent_not_granted" | "marketing_suppressed"
  | "marketing_suppression_unavailable" | "marketing_unsubscribe_unavailable" | "marketing_documents_unavailable" | ReturnReminderDispatchCode };

export function createMarketingDispatchCheck(dependencies: {
  environment?: () => MarketingEnvironment;
  reviewed?: () => boolean;
  documentSet?: () => string | undefined;
  gcpStore?: (env: MarketingEnvironment) => boolean;
  suppression?: () => MarketingSuppressionRepository;
  permission?: MarketingPermissionReader;
  reminder?: ReturnType<typeof createReturnReminderDispatchCheck>;
} = {}) {
  return async (row: ClaimedOutboxRow): Promise<MarketingDispatchDecision> => {
    const refuse = (code: Extract<MarketingDispatchDecision, { allowed: false }>["code"]): MarketingDispatchDecision => ({ allowed: false, code });
    let env: MarketingEnvironment;
    try { env = (dependencies.environment ?? (() => process.env))(); }
    catch { return refuse("marketing_configuration_unavailable"); }
    const surface = marketingSurface(env);
    if (surface === "legacy") return { allowed: true }; // Careers/main unchanged.
    if (surface !== "rewards") return refuse("marketing_configuration_unavailable");
    const purpose = messagingPurpose(row.templateKey);
    if (purpose === "essential") return { allowed: true }; // Never depends on marketing consent/flags.
    if (purpose !== "marketing") return refuse("marketing_template_unreviewed");
    try {
      if (env.REWARDS_MARKETING_ENABLED !== "true" || (dependencies.reviewed ?? (() => !REWARDS_POLICIES_REQUIRE_REVIEW))() !== true) return refuse("marketing_disabled");
    } catch { return refuse("marketing_disabled"); }
    let documentSet: string;
    try {
      // The owner binds this to independently approved API manifest bytes.
      // A digest alone is neither review approval nor a receipt/grant.
      const value = (dependencies.documentSet ?? (() => env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256))();
      if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) throw new Error();
      documentSet = value;
    } catch { return refuse("marketing_documents_unavailable"); }
    try {
      if ((dependencies.gcpStore ?? ((value) => resolveMessagingStore(value) === "cloud-sql"))(env) !== true) throw new Error();
    } catch { return refuse("marketing_configuration_unavailable"); }
    let recipient: string;
    try {
      recipient = marketingEmail(row.toEmail);
      const vars = row.vars as Record<string, unknown> | null;
      if (!vars || typeof vars !== "object" || Array.isArray(vars) || typeof vars.unsubscribeUrl !== "string") throw new Error();
      const url = new URL(vars.unsubscribeUrl);
      if (url.origin !== env.REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN || url.pathname !== "/unsubscribe" || url.hash
        || url.username || url.password || [...url.searchParams.keys()].join(",") !== "token"
        || readMarketingUnsubscribeToken(url.searchParams.get("token")!, env) !== recipient) throw new Error();
    } catch { return refuse("marketing_unsubscribe_unavailable"); }
    let suppression: MarketingSuppressionRepository;
    try {
      suppression = (dependencies.suppression ?? (() => marketingSuppressionRepository(env)))();
      const status = await suppression.marketingSuppressionStatus(recipient);
      if (status.contractVersion !== 1 || typeof status.suppressed !== "boolean") throw new Error();
      if (status.suppressed) return refuse("marketing_suppressed");
    } catch { return refuse("marketing_suppression_unavailable"); }
    // The default server-only reader requires its own exact-true capability and
    // private Google transport; it never borrows a member/browser session.
    const readPermission = dependencies.permission ?? createMarketingPermissionReader({ environment: () => env });
    if (row.entityType !== "rewards_member" || !row.entityId
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(row.entityId)) {
      return refuse("marketing_consent_unavailable");
    }
    try {
      const permission = await readPermission({ recipient, entityType: row.entityType, entityId: row.entityId, documentSet });
      if (!permission || permission.memberId !== row.entityId || permission.purpose !== "promotional_email" || permission.recipient !== recipient
        || permission.documentSet !== documentSet || typeof permission.currentApprovedGrant !== "boolean") throw new Error();
      if (!permission.currentApprovedGrant) return refuse("marketing_consent_not_granted");
    } catch { return refuse("marketing_consent_unavailable"); }
    // The existing real sender re-enters here after rendering and before every
    // provider retry. Only this promotional key can carry reminder admission.
    const reminder = row.templateKey === "rewards-promotion-v1"
      ? await (dependencies.reminder ?? createReturnReminderDispatchCheck({ environment: dependencies.environment }))(row)
        .catch(() => ({ allowed: false as const, code: "reminder_dispatch_unavailable" as const }))
      : { allowed: true as const, finish: () => ({ allowed: true as const }) };
    if (!reminder.allowed) return refuse(reminder.code);
    // Permission lookup may await the API. Recheck opt-out after that wait,
    // rather than sending against a suppression result from before it.
    try {
      const status = await suppression.marketingSuppressionStatus(recipient);
      if (status.contractVersion !== 1 || typeof status.suppressed !== "boolean") throw new Error();
      return status.suppressed ? refuse("marketing_suppressed") : reminder.finish();
    } catch { return refuse("marketing_suppression_unavailable"); }
  };
}

// Same durable source authority as scheduled admission. Construction grants
// nothing; every actual promotional send repeats all current refusal gates.
export const checkMarketingDispatch = createMarketingDispatchCheck({
  reminder: async row => createCurrentReturnReminderAuthority().dispatchCheck(row),
});
