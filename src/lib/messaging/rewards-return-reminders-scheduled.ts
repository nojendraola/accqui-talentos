import "server-only";

import { OAuth2Client, type TokenPayload } from "google-auth-library";
import type { MarketingEnvironment } from "./marketing-contract";
import type { RewardsCampaignAuthority } from "./rewards-campaign-producer";
import { createRewardsReturnReminders, type ReturnReminderSelection } from "./rewards-return-reminders";
import { requireRewardsCampaignConfiguration } from "@/lib/email/rewards-promotional-template";

const oidc = new OAuth2Client();
type WorkerDependencies = NonNullable<Parameters<typeof createRewardsReturnReminders>[0]>;

/** Server-selected audience only. There is no request DTO, generic CRON_SECRET
 * fallback, cadence or enabled route. Exact Google signature/audience/caller
 * verification precedes source reads. Parent supplies its existing approved
 * source projection and mounts this in its scheduler composition when accepted. */
export function createReturnReminderScheduledRun(dependencies: Omit<WorkerDependencies, "authorize"> & {
  selectDue?: () => Promise<readonly ReturnReminderSelection[]>;
  batchLimit?: number;
  verifyToken?: (token: string, audience: string) => Promise<TokenPayload | undefined>;
} = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  const now = dependencies.now ?? (() => new Date());
  return async (request: Request) => {
    const refuse = () => ({ status: "refused" as const, code: "reminder_scheduler_unavailable" as const });
    try {
      const env: MarketingEnvironment = environment();
      if (env.REWARDS_RETURN_REMINDERS_ENABLED !== "true" || env.GOOGLE_APPLICATION_CREDENTIALS) return refuse();
      requireRewardsCampaignConfiguration(env, true);
      const audience = env.REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE;
      const account = env.REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT;
      if (!audience || !account || !/^[a-z][a-z0-9-]*@[a-z][a-z0-9-]*\.iam\.gserviceaccount\.com$/.test(account)) return refuse();
      const url = new URL(audience);
      if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash || url.href !== audience
        || request.method !== "POST" || request.url !== audience || request.body !== null) return refuse();
      const header = request.headers.get("authorization");
      if (!header?.startsWith("Bearer ")) return refuse();
      const token = header.slice(7);
      if (token.length > 16_384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return refuse();
      const payload = await (dependencies.verifyToken ?? (async (idToken, aud) =>
        (await oidc.verifyIdToken({ idToken, audience: aud })).getPayload()))(token, audience);
      const authority = (): RewardsCampaignAuthority | null => {
        const current = environment();
        if (!payload || current.REWARDS_RETURN_REMINDERS_ENABLED !== "true" || current.GOOGLE_APPLICATION_CREDENTIALS
          || current.REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE !== audience
          || current.REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT !== account
          || payload.aud !== audience || payload.email !== account || payload.email_verified !== true
          || !["https://accounts.google.com", "accounts.google.com"].includes(payload.iss)
          || !payload.sub || !Number.isSafeInteger(payload.exp) || payload.exp * 1000 <= now().getTime()) return null;
        return { kind: "job", surface: "rewards", capability: "promotional_email", subject: payload.sub };
      };
      const limit = dependencies.batchLimit;
      if (!authority() || !Number.isSafeInteger(limit) || limit! < 1 || limit! > 25 || !dependencies.selectDue) return refuse();
      const selections = await dependencies.selectDue();
      if (!Array.isArray(selections) || selections.length > limit! || !authority()) return refuse();
      const worker = createRewardsReturnReminders({ ...dependencies, authorize: async () => authority() });
      const results = [];
      for (const selection of selections) {
        if (!authority()) return refuse();
        results.push(await worker.runDue(structuredClone(selection)));
      }
      return { status: "processed" as const, results };
    } catch { return refuse(); }
  };
}
