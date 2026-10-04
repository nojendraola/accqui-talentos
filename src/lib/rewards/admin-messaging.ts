import "server-only";

import { z } from "zod";
import { CloudSqlMessagingRepository } from "@/lib/messaging/cloud-sql";
import { platformCloudSqlExecutor } from "@/lib/platform/cloud-sql";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";

export const ADMIN_MESSAGING_OUTBOX_LIMIT = 200;
export const ADMIN_MESSAGING_SEND_LIMIT = 20;

type Environment = Readonly<Record<string, string | undefined>>;

// Mirror the existing selector's GCP gates without importing its Supabase
// adapter into this Rewards-only reader. Keep parity covered by focused tests.
export function adminMessagingStoreState(environment: Environment): "ready" | "disabled" | "unavailable" {
  const surface = (environment.ACCQUI_PRODUCT_SURFACE ?? environment.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE ?? "main").trim().toLowerCase();
  const selected = (surface === "rewards"
    ? environment.ACCQUI_REWARDS_MESSAGING_STORE ?? environment.ACCQUI_MESSAGING_STORE
    : environment.ACCQUI_MESSAGING_STORE)?.trim() || "supabase";
  if (selected === "supabase") return "disabled";
  const project = "accqui-rewards-production";
  if (surface !== "rewards" || selected !== "cloud-sql" ||
    environment.ACCQUI_MESSAGING_CLOUDSQL_ENABLED !== "true" ||
    environment.ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED !== "true" ||
    environment.GOOGLE_CLOUD_PROJECT !== project ||
    environment.ACCQUI_PLATFORM_SQL_DATABASE !== "accqui_platform") return "unavailable";
  const user = environment.ACCQUI_PLATFORM_SQL_USER?.trim().replace(/\.gserviceaccount\.com$/u, "");
  const staging = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT === "staging" &&
    environment.ACCQUI_PLATFORM_SQL_INSTANCE === `${project}:europe-west2:accqui-platform-staging` &&
    user === `accqui-platform-runtime-stg@${project}.iam`;
  const production = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT === "production" &&
    environment.ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED === "true" &&
    environment.ACCQUI_PLATFORM_SQL_INSTANCE === `${project}:europe-west2:accqui-platform-production` &&
    user === `accqui-platform-runtime-prod@${project}.iam`;
  return staging || production ? "ready" : "unavailable";
}

const outboxSchema = z.array(z.object({ status: z.enum(["queued", "sending", "failed"]) })).max(ADMIN_MESSAGING_OUTBOX_LIMIT);
const sendSchema = z.array(z.object({
  status: z.enum(["sent", "failed", "skipped_disabled", "skipped_no_key"]),
  createdAt: z.iso.datetime({ offset: true }),
})).max(ADMIN_MESSAGING_SEND_LIMIT);

export type AdminMessagingSnapshot =
  | { state: "forbidden" | "disabled" | "unavailable" }
  | { state: "ready"; dispatchEnabled: boolean; queue: { queued: number; sending: number; failed: number }; queueAtLimit: boolean; sends: z.infer<typeof sendSchema> };

export async function getAdminMessagingSnapshot(): Promise<AdminMessagingSnapshot> {
  try { await requireRewardsSuperAdmin(); } catch { return { state: "forbidden" }; }
  const selection = adminMessagingStoreState(process.env);
  if (selection !== "ready") return { state: selection };
  try {
    const repository = new CloudSqlMessagingRepository(platformCloudSqlExecutor());
    const [outbox, records] = await Promise.all([
      repository.listActiveOutbox(ADMIN_MESSAGING_OUTBOX_LIMIT),
      repository.listSendRecords({ limit: ADMIN_MESSAGING_SEND_LIMIT }),
    ]);
    // Allowlist projections strip recipients, error text, entity references,
    // message content and template keys before anything reaches the view.
    const queueRows = outboxSchema.parse(outbox);
    const sends = sendSchema.parse(records);
    const queue = { queued: 0, sending: 0, failed: 0 };
    for (const row of queueRows) queue[row.status] += 1;
    return { state: "ready", dispatchEnabled: process.env.OUTBOX_ENABLED === "true", queue, queueAtLimit: queueRows.length === ADMIN_MESSAGING_OUTBOX_LIMIT, sends };
  } catch { return { state: "unavailable" }; }
}
