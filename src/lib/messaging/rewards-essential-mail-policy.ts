/** Rewards-only queue admission; row content cannot expand the reviewed recipe. */
export type RewardsEssentialMailRow = Readonly<{
  templateKey: string;
  entityType: string | null;
  entityId: string | null;
  createdAt: string;
  scheduledFor: string;
  status: string;
  attempts: number;
  sentAt: string | null;
  previousDelivery: "none" | "sent" | "unknown";
}>;
export type RewardsEssentialMailConfig = Readonly<Record<string, string | undefined>>;
export const REWARDS_ESSENTIAL_MAIL_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;
function timestamp(value: string | undefined): number {
  return value && ISO.test(value) ? Date.parse(value) : NaN;
}

export function rewardsEssentialMailConfiguration(config: RewardsEssentialMailConfig, now: Date):
  { allowed: true; cutoff: string } | { allowed: false; reason: string } {
  if (config.REWARDS_ESSENTIAL_MAIL_ENABLED !== "true") return { allowed: false, reason: "defaults_disabled" };
  const cutoff = config.REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT;
  const time = timestamp(cutoff);
  if (config.ACCQUI_PRODUCT_SURFACE !== "rewards" || config.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE !== "rewards"
    || config.ACCQUI_REWARDS_MESSAGING_STORE !== "cloud-sql"
    || config.ACCQUI_MESSAGING_CLOUDSQL_ENABLED !== "true"
    || config.ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED !== "true"
    || config.ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED !== "true"
    || config.GOOGLE_CLOUD_PROJECT !== "accqui-rewards-production"
    || config.ACCQUI_DEPLOYMENT_ENVIRONMENT !== "production"
    || config.ACCQUI_PLATFORM_SQL_DATABASE !== "accqui_platform"
    || config.ACCQUI_PLATFORM_SQL_INSTANCE !== "accqui-rewards-production:europe-west2:accqui-platform-production"
    || config.ACCQUI_PLATFORM_SQL_USER?.trim().replace(/\.gserviceaccount\.com$/u, "") !== "accqui-platform-runtime-prod@accqui-rewards-production.iam"
    || config.OUTBOX_ENABLED !== "false" || !Number.isFinite(time) || !Number.isFinite(now.getTime()) || time > now.getTime()) {
    return { allowed: false, reason: "configuration_invalid" };
  }
  return { allowed: true, cutoff: cutoff! };
}

export function evaluateRewardsEssentialMail(row: RewardsEssentialMailRow, config: RewardsEssentialMailConfig, now: Date):
  { allowed: boolean; reason: string } {
  const configuration = rewardsEssentialMailConfiguration(config, now);
  if (!configuration.allowed) return configuration;
  if (row.templateKey !== "offer-vouchers") return { allowed: false, reason: "template_unreviewed" };
  if (row.entityType !== "offer_recipient" || typeof row.entityId !== "string" || !UUID.test(row.entityId)) {
    return { allowed: false, reason: "provenance_invalid" };
  }
  const created = timestamp(row.createdAt), scheduled = timestamp(row.scheduledFor), time = now.getTime();
  if (!Number.isFinite(created) || !Number.isFinite(scheduled) || created > time || scheduled > time) {
    return { allowed: false, reason: "timestamp_invalid" };
  }
  if (created < timestamp(configuration.cutoff)) return { allowed: false, reason: "before_activation" };
  if (time - created > REWARDS_ESSENTIAL_MAIL_MAX_AGE_MS || time - scheduled > REWARDS_ESSENTIAL_MAIL_MAX_AGE_MS) {
    return { allowed: false, reason: "stale" };
  }
  if (row.status !== "queued" || row.attempts !== 0 || row.sentAt !== null) return { allowed: false, reason: "not_fresh" };
  if (row.previousDelivery !== "none") return { allowed: false, reason: "previous_delivery" };
  return { allowed: true, reason: "allowed" };
}
