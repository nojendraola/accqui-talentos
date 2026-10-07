import "server-only";
import { createHash } from "node:crypto";
import { CloudSqlMessagingRepository } from "./cloud-sql";
import { platformCloudSqlExecutor, type PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import { renderWithVerifiedOverride } from "@/lib/email/template-loader";
import { evaluateRewardsEssentialMail, rewardsEssentialMailConfiguration, type RewardsEssentialMailConfig } from "./rewards-essential-mail-policy";
import { sendRewardsEssentialMail, type RewardsProviderOutcome } from "./rewards-essential-mail-provider";
import type { RenderedEmail } from "@/lib/email/templates";
import { createRewardsEssentialMailAuthority } from "./rewards-essential-mail-authority";

type Claimed = { id: string; template_key: string; to_email: string; vars: Record<string, unknown>;
  entity_type: string; entity_id: string; attempts: number; created_at: Date | string;
  scheduled_for: Date | string; claim_token: string };
type Queued = { result: { status: "queued" | "sent" | "sending" | "blocked" | "conflict"; id?: string } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const asIso = (value: Date | string): string => value instanceof Date ? value.toISOString() : value;

/** Disjoint dispatch lane: never calls the legacy claim/recovery or sender. */
export function createRewardsEssentialMailRuntime(dependencies: {
  environment?: () => RewardsEssentialMailConfig; now?: () => Date; sql?: PlatformSqlExecutor;
  render?: (vars: Record<string, unknown>) => Promise<RenderedEmail | null>;
  suppression?: (email: string) => Promise<boolean>;
  deliver?: (input: { to: string; deliveryKey: string; rendered: RenderedEmail }) => Promise<RewardsProviderOutcome>;
  authority?: ReturnType<typeof createRewardsEssentialMailAuthority>;
} = {}) {
  const env = dependencies.environment ?? (() => process.env);
  const now = dependencies.now ?? (() => new Date());
  const sql = dependencies.sql ?? platformCloudSqlExecutor();
  const messaging = new CloudSqlMessagingRepository(sql);
  const render = dependencies.render ?? (async vars => {
    // Strict reads surround the existing registry/override/legal-footer renderer.
    // Its legacy fallback cannot silently bypass a paused or unavailable template.
    const before = await messaging.getTemplateOverride("offer-vouchers");
    if (before?.disabled) return null;
    const rendered = renderWithVerifiedOverride("offer-vouchers", vars, before);
    const after = await messaging.getTemplateOverride("offer-vouchers");
    if (after?.disabled || JSON.stringify(before) !== JSON.stringify(after)) return null;
    return rendered;
  });
  const suppressed = dependencies.suppression ?? (email => messaging.isEmailSuppressed(email));
  const deliver = dependencies.deliver ?? (input => sendRewardsEssentialMail(input, env()));
  const authority = dependencies.authority ?? createRewardsEssentialMailAuthority({ environment: env });

  function currentRequest(row: Claimed) {
    const ids = row.vars._rewardsVoucherIds;
    const vouchers = row.vars.vouchers;
    if (!Array.isArray(ids) || !Array.isArray(vouchers) || ids.length !== vouchers.length
      || !ids.length || ids.length > 20 || ids.some(id => typeof id !== "string" || !UUID.test(id))
      || new Set(ids).size !== ids.length || typeof row.vars.recipientName !== "string") throw new Error();
    return { recipientId: row.entity_id, email: row.to_email.trim().toLowerCase(), recipientName: row.vars.recipientName,
      vouchers: vouchers.map((item, index) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error();
        const value = item as Record<string, unknown>;
        if (["code", "partnerName", "offerTitle", "terms"].some(key => typeof value[key] !== "string")) throw new Error();
        return { id: ids[index] as string, code: value.code as string, partnerName: value.partnerName as string,
          offerTitle: value.offerTitle as string, terms: value.terms as string };
      }) };
  }

  async function dispatch(onlyKey: string | null = null) {
    const configuration = rewardsEssentialMailConfiguration(env(), now());
    if (!configuration.allowed) return { enabled: false, processed: 0, sent: 0, blocked: 0, unsettled: 0 };
    if (onlyKey !== null && !/^[0-9a-f]{64}$/u.test(onlyKey)) throw new Error("rewards_mail_key_invalid");
    const { rows } = await sql.query<Claimed>(
      "SELECT * FROM accqui_runtime.messaging_rewards_essential_claim($1::timestamptz,$2::text,$3::integer)",
      [configuration.cutoff, onlyKey, onlyKey ? 1 : 5],
    );
    let sent = 0, blocked = 0, unsettled = 0;
    for (const row of rows) {
      let providerId: string | null = null;
      try {
        // SQL has already changed queued/0 to sending/1 under an exact nonce.
        // Recheck the admitted baseline and current environment before delivery.
        if (row.attempts !== 1 || !UUID.test(row.id) || !UUID.test(row.claim_token)) throw new Error();
        const admitted = { templateKey: row.template_key, entityType: row.entity_type, entityId: row.entity_id,
          createdAt: asIso(row.created_at), scheduledFor: asIso(row.scheduled_for), status: "queued", attempts: 0,
          sentAt: null, previousDelivery: "none" as const };
        const policy = evaluateRewardsEssentialMail(admitted, env(), now());
        if (!policy.allowed || !row.vars || Array.isArray(row.vars) || typeof row.vars !== "object" || await suppressed(row.to_email)) throw new Error();
        const context = currentRequest(row);
        if (!await authority.eligible(context)) throw new Error();
        const rendered = await render(row.vars);
        if (!rendered || await suppressed(row.to_email)) throw new Error();
        if (!await authority.eligible(context)) throw new Error();
        // Awaited rendering/suppression can cross the age boundary or a new cutoff.
        // Re-admit immediately before the sole provider attempt, not just the flag.
        if (!evaluateRewardsEssentialMail(admitted, env(), now()).allowed) throw new Error();
        // Claim UUID remains stable across provider-level duplicate requests.
        const result = await deliver({ to: row.to_email, deliveryKey: createHash("sha256").update(row.id).digest("hex"), rendered });
        if (result.outcome === "sent") providerId = result.providerMessageId;
      } catch { /* Unknown outcomes are held, never replayed. */ }
      if (providerId) {
        try {
          const context = currentRequest(row);
          if (!await authority.settle({ recipientId: row.entity_id, voucherIds: context.vouchers.map(item => item.id),
            outcome: "sent", providerMessageId: providerId })) { unsettled++; continue; }
        } catch { unsettled++; continue; }
      }
      try {
        const settled = await sql.query<{ settled: boolean }>(
          "SELECT accqui_runtime.messaging_rewards_essential_settle($1::uuid,$2::uuid,$3::text,$4::text) AS settled",
          [row.id, row.claim_token, providerId ? "sent" : "blocked", providerId],
        );
        if (settled.rows[0]?.settled !== true) { unsettled++; continue; }
        if (providerId) sent++; else blocked++;
      } catch { unsettled++; }
    }
    return { enabled: true, processed: rows.length, sent, blocked, unsettled };
  }

  return {
    dispatch,
    async sendVoucher(input: { recipientId: string; to: string; vars: Record<string, unknown>; voucherIds: readonly string[]; occurrenceKey: string }): Promise<"sent" | "failed" | "skipped" | "pending"> {
      const configuration = rewardsEssentialMailConfiguration(env(), now());
      if (!configuration.allowed) return "skipped";
      if (!UUID.test(input.recipientId) || !input.occurrenceKey.startsWith(`offer-vouchers:${input.recipientId}:`)
        || !input.voucherIds?.length || input.voucherIds.length > 20
        || input.voucherIds.some(id => !UUID.test(id)) || new Set(input.voucherIds).size !== input.voucherIds.length) return "failed";
      const key = createHash("sha256").update(input.occurrenceKey).digest("hex");
      try {
        const enqueue = async () => sql.query<Queued>(
          "SELECT accqui_runtime.messaging_rewards_essential_enqueue($1::text,$2::uuid,$3::text,$4::jsonb,$5::timestamptz) AS result",
          [key, input.recipientId, input.to, JSON.stringify({ ...input.vars, _rewardsVoucherIds: input.voucherIds }), configuration.cutoff],
        );
        const queued = (await enqueue()).rows[0]?.result;
        if (queued?.status === "sent") return "sent";
        if (queued?.status === "sending" || queued?.status === "blocked") return "pending";
        if (queued?.status === "conflict") return "failed";
        if (queued?.status !== "queued") return "pending";
        await dispatch(key);
        // A repeat is a status read for the identical occurrence, never new work.
        const status = (await enqueue()).rows[0]?.result.status;
        return status === "sent" ? "sent" : status === "conflict" ? "failed" : "pending";
      } catch {
        // SQL may have committed despite a lost response, including after a
        // confirmed provider send. Uncertainty never becomes a resend prompt.
        return "pending";
      }
    },
  };
}
