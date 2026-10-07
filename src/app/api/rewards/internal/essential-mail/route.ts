import { OAuth2Client } from "google-auth-library";
import { createRewardsEssentialMailRuntime } from "@/lib/messaging/rewards-essential-mail-runtime";
import { rewardsEssentialMailConfiguration } from "@/lib/messaging/rewards-essential-mail-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;
const oidc = new OAuth2Client();
const audience = "https://accqui-web-rewards-production-piczaj4d5q-nw.a.run.app";
const scheduler = "accqui-rw-mail-schedule-prod@accqui-rewards-production.iam.gserviceaccount.com";
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  // No browser session, CRON_SECRET, forwarded identity, body or query can grant delivery.
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/u)?.[1];
  if (!token || process.env.REWARDS_ESSENTIAL_SCHEDULER_AUDIENCE !== audience
    || process.env.REWARDS_ESSENTIAL_SCHEDULER_SERVICE_ACCOUNT !== scheduler) return json({ error: "unauthorized" }, 401);
  try {
    const payload = (await oidc.verifyIdToken({ idToken: token, audience })).getPayload();
    if (payload?.email !== scheduler || payload.email_verified !== true) return json({ error: "unauthorized" }, 401);
  } catch { return json({ error: "unauthorized" }, 401); }
  if (!rewardsEssentialMailConfiguration(process.env, new Date()).allowed) return json({ enabled: false });
  try {
    const result = await createRewardsEssentialMailRuntime().dispatch();
    return json(result, result.unsettled ? 503 : 200);
  } catch { return json({ error: "rewards_mail_unavailable" }, 503); }
}
