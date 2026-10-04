import "server-only";
import { headers } from "next/headers";
import type { z } from "zod";
import { requireRewardsSuperAdmin } from "./partner-access";
import { rewardsApiBearerCredential } from "./api-credential";
import { rewardsApiFetch } from "./private-api-transport";
import { referralUuid } from "@/app/admin/rewards/referral-rules/contract";
import { referralCampaign, referralCampaignList, referralCampaignPauseInput, referralCampaignProgress, referralCampaignVersionInput } from "./referral-campaign-contract";

type Environment = Readonly<Record<string, string | undefined>>;
// 200 maximum-width canonical DTOs use 110,215 compact bytes; allow bounded
// JSON formatting overhead while retaining both declared and streamed limits.
const MAX_CAMPAIGN_LIST_BYTES = 262144;
export function referralCampaignsEnabled(env: Environment = process.env): boolean {
  return env.REWARDS_REFERRAL_CAMPAIGNS_ENABLED === "true" && env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED === "true"
    && env.ACCQUI_BROWSER_IDENTITY_MODE === "identity-platform" && env.ACCQUI_PRODUCT_SURFACE === "rewards"
    && env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE === "rewards";
}
export class ReferralCampaignTransportError extends Error {
  constructor(readonly code: "disabled" | "forbidden" | "invalid" | "origin" | "conflict" | "unavailable", readonly attempted = false) {
    super("Referral campaign request could not be confirmed."); this.name = "ReferralCampaignTransportError";
  }
}
async function actionOrigin() {
  const incoming = await headers(), supplied = incoming.get("origin"), host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
  const protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
  try {
    const url = new URL(supplied ?? "");
    if (!supplied || !host || url.origin !== supplied || url.host !== host || !["https:", "http:"].includes(url.protocol)
      || (protocol && url.protocol !== `${protocol}:`) || (incoming.get("sec-fetch-site") && incoming.get("sec-fetch-site") !== "same-origin")) throw new Error();
  } catch { throw new ReferralCampaignTransportError("origin"); }
}
function apiOrigin(env: Environment) {
  try { const url = new URL(env.REWARDS_API_BASE_URL ?? "");
    if (url.origin !== env.REWARDS_API_BASE_URL || url.protocol !== "https:" || url.username || url.password || url.port) throw new Error();
    return url.origin;
  } catch { throw new ReferralCampaignTransportError("unavailable"); }
}
export function createReferralCampaignTransport(dependencies: {
  environment?: () => Environment; authorize?: typeof requireRewardsSuperAdmin; credential?: typeof rewardsApiBearerCredential;
  actionOrigin?: () => Promise<void>; fetch?: typeof rewardsApiFetch;
} = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  type Operation = "list" | "version" | "pause" | "progress";
  async function run<T>(operation: Operation, schema: z.ZodType<T>, input?: unknown, requestId?: unknown, confirm?: unknown): Promise<T> {
    const admin = operation !== "progress", write = operation === "version" || operation === "pause";
    let attempted = false, timer: ReturnType<typeof setTimeout> | undefined, reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const controller = new AbortController(), cancel = () => { void reader?.cancel().catch(() => {}); };
    controller.signal.addEventListener("abort", cancel, { once: true });
    const enabled = () => referralCampaignsEnabled(environment()) && (!admin || environment().REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED === "true");
    try {
      const deadline = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new ReferralCampaignTransportError("unavailable", attempted)); }, 10000); });
      return await Promise.race([deadline, (async () => {
        if (admin) {
          let actor;
          try { actor = await (dependencies.authorize ?? requireRewardsSuperAdmin)(); } catch { throw new ReferralCampaignTransportError("forbidden"); }
          if (!actor || actor.role !== "super_admin" || typeof actor.userId !== "string" || !actor.userId.trim()) throw new ReferralCampaignTransportError("forbidden");
        }
        controller.signal.throwIfAborted();
        if (!enabled()) throw new ReferralCampaignTransportError("disabled");
        let body: z.infer<typeof referralCampaignVersionInput> | z.infer<typeof referralCampaignPauseInput> | undefined, id: string | undefined;
        if (write) {
          try { if (confirm !== true) throw new Error();
            body = operation === "version" ? referralCampaignVersionInput.parse(input) : referralCampaignPauseInput.parse(input);
            id = referralUuid.parse(requestId);
          } catch { throw new ReferralCampaignTransportError("invalid"); }
          try { await (dependencies.actionOrigin ?? actionOrigin)(); } catch { throw new ReferralCampaignTransportError("origin"); }
        }
        let credential: string;
        try { credential = await (dependencies.credential ?? rewardsApiBearerCredential)(); } catch { throw new ReferralCampaignTransportError("forbidden"); }
        controller.signal.throwIfAborted();
        if (!enabled()) throw new ReferralCampaignTransportError("disabled");
        if (!credential || /[\r\n]/.test(credential)) throw new ReferralCampaignTransportError("forbidden");
        const path = admin ? `/v1/web/admin/ops/referral-campaigns${operation === "version" ? "/versions" : operation === "pause" ? "/pause" : ""}` : "/v1/web/referrals/campaign-progress";
        const target = `${apiOrigin(environment())}${path}`;
        attempted = true;
        const response = await (dependencies.fetch ?? rewardsApiFetch)(target, { method: write ? "POST" : "GET", cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
          headers: { authorization: `Bearer ${credential}`, accept: "application/json", "cache-control": "private, no-store",
            ...(write ? { "content-type": "application/json", "x-request-id": id! } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        controller.signal.throwIfAborted();
        if ([400, 401, 403, 409, 503].includes(response.status)) {
          await response.body?.cancel();
          throw new ReferralCampaignTransportError(response.status === 400 ? "invalid" : response.status === 409 ? "conflict" : response.status === 503 ? "disabled" : "forbidden", attempted);
        }
        const limit = operation === "list" ? MAX_CAMPAIGN_LIST_BYTES : 4096;
        if (response.status !== (operation === "version" ? 201 : 200) || response.redirected || (response.url && response.url !== target)
          || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new Error();
        const length = response.headers.get("content-length");
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) throw new Error();
        reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
        while (true) { controller.signal.throwIfAborted(); const chunk = await reader.read(); if (chunk.done) break;
          size += chunk.value.byteLength; if (size > limit) throw new Error(); chunks.push(chunk.value); }
        controller.signal.throwIfAborted();
        const result = schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
        if (write) {
          const saved = referralCampaign.parse(result);
          if (operation === "version") {
            const supplied = referralCampaignVersionInput.parse(body);
            // Replay includes the current pause projection; only committed terms
            // must match the unchanged creation request.
            if (Object.keys(supplied).some(key => key !== "reason" && saved.terms[key as keyof typeof saved.terms] !== supplied[key as keyof typeof supplied])) throw new Error();
          } else {
            const supplied = referralCampaignPauseInput.parse(body);
            if (!saved.enrollmentPaused || saved.terms.campaignId !== supplied.campaignId || saved.terms.campaignVersion !== supplied.campaignVersion) throw new Error();
          }
        }
        return result;
      })()]);
    } catch (error) { throw error instanceof ReferralCampaignTransportError ? error : new ReferralCampaignTransportError("unavailable", attempted); }
    finally { if (timer) clearTimeout(timer); controller.abort(); controller.signal.removeEventListener("abort", cancel); reader?.releaseLock(); }
  }
  return { list: () => run("list", referralCampaignList), createVersion: (input: unknown, requestId: unknown, confirm: unknown) => run("version", referralCampaign, input, requestId, confirm),
    pause: (input: unknown, requestId: unknown, confirm: unknown) => run("pause", referralCampaign, input, requestId, confirm), progress: () => run("progress", referralCampaignProgress) };
}
export const referralCampaignTransport = createReferralCampaignTransport();
