import "server-only";
import { headers } from "next/headers";
import { requireRewardsSuperAdmin } from "./partner-access";
import { rewardsApiBearerCredential } from "./api-credential";
import { rewardsApiFetch } from "./private-api-transport";
import { referralPair, referralPreview, referralRuleInput, referralRules, referralUuid } from "@/app/admin/rewards/referral-rules/contract";
import type { z } from "zod";

type Environment = Readonly<Record<string, string | undefined>>;
export function referralRulesEnabled(env: Environment = process.env): boolean {
  return env.REWARDS_REFERRAL_RULES_ENABLED === "true" && env.REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED === "true"
    && env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED === "true" && env.ACCQUI_BROWSER_IDENTITY_MODE === "identity-platform"
    && env.ACCQUI_PRODUCT_SURFACE === "rewards" && env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE === "rewards";
}
export class ReferralRulesTransportError extends Error {
  constructor(readonly code: "disabled" | "forbidden" | "invalid" | "origin" | "conflict" | "unavailable", readonly attempted = false) {
    super("Referral rule request could not be confirmed."); this.name = "ReferralRulesTransportError";
  }
}
async function actionOrigin() {
  const incoming = await headers();
  const origin = incoming.get("origin"), host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
  const protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
  try {
    const url = new URL(origin ?? "");
    if (!origin || !host || url.origin !== origin || url.host !== host || !["https:", "http:"].includes(url.protocol)
      || (protocol && url.protocol !== `${protocol}:`) || (incoming.get("sec-fetch-site") && incoming.get("sec-fetch-site") !== "same-origin")) throw new Error();
  } catch { throw new ReferralRulesTransportError("origin"); }
}
function origin(env: Environment) {
  try { const url = new URL(env.REWARDS_API_BASE_URL ?? "");
    if (url.origin !== env.REWARDS_API_BASE_URL || url.protocol !== "https:" || url.username || url.password || url.port) throw new Error();
    return url.origin;
  } catch { throw new ReferralRulesTransportError("unavailable"); }
}

/** Only these three private API operations exist. Runtime callbacks reuse the
 * revocation-checked GCP session, current exact Super Admin and independent
 * private invoker signature. No caller credentials or execute path accepted. */
export function createReferralRulesTransport(dependencies: {
  environment?: () => Environment; authorize?: typeof requireRewardsSuperAdmin; credential?: typeof rewardsApiBearerCredential;
  actionOrigin?: () => Promise<void>; fetch?: typeof rewardsApiFetch;
} = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  async function run<T>(path: "" | "/versions" | "/preview", schema: z.ZodType<T>, input?: unknown, requestId?: unknown, confirm?: unknown): Promise<T> {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined; let attempted = false;
    const cancel = () => { void reader?.cancel().catch(() => {}); };
    controller.signal.addEventListener("abort", cancel, { once: true });
    try {
      const deadline = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new ReferralRulesTransportError("unavailable", attempted)); }, 10000); });
      return await Promise.race([deadline, (async () => {
        let actor;
        try { actor = await (dependencies.authorize ?? requireRewardsSuperAdmin)(); }
        catch { throw new ReferralRulesTransportError("forbidden"); }
        if (!actor || actor.role !== "super_admin" || typeof actor.userId !== "string" || !actor.userId.trim()) throw new ReferralRulesTransportError("forbidden");
        controller.signal.throwIfAborted();
        if (!referralRulesEnabled(environment())) throw new ReferralRulesTransportError("disabled");
        let body: z.infer<typeof referralRuleInput> | z.infer<typeof referralPair> | undefined, id: string | undefined;
        try {
          if (path === "/versions") { if (confirm !== true) throw new Error(); body = referralRuleInput.parse(input); id = referralUuid.parse(requestId); }
          else if (path === "/preview") body = referralPair.parse(input);
        } catch { throw new ReferralRulesTransportError("invalid"); }
        if (path) {
          try { await (dependencies.actionOrigin ?? actionOrigin)(); } catch { throw new ReferralRulesTransportError("origin"); }
        }
        let credential: string;
        try { credential = await (dependencies.credential ?? rewardsApiBearerCredential)(); }
        catch { throw new ReferralRulesTransportError("forbidden"); }
        controller.signal.throwIfAborted();
        if (!referralRulesEnabled(environment())) throw new ReferralRulesTransportError("disabled");
        if (!credential || /[\r\n]/.test(credential)) throw new ReferralRulesTransportError("forbidden");
        const target = `${origin(environment())}/v1/web/admin/ops/referral-rules${path}`;
        attempted = true;
        const response = await (dependencies.fetch ?? rewardsApiFetch)(target, { method: path ? "POST" : "GET",
          headers: { authorization: `Bearer ${credential}`, accept: "application/json", "cache-control": "private, no-store",
            ...(path ? { "content-type": "application/json" } : {}), ...(id ? { "x-request-id": id } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}), credentials: "omit", redirect: "error", cache: "no-store", signal: controller.signal });
        controller.signal.throwIfAborted();
        if ([401, 403, 400, 409, 503].includes(response.status)) {
          const code = response.status === 400 ? "invalid" : response.status === 409 ? "conflict" : response.status === 503 ? "disabled" : "forbidden";
          throw new ReferralRulesTransportError(code, attempted);
        }
        if (response.status !== (path === "/versions" ? 201 : 200) || response.redirected || (response.url && response.url !== target)
          || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new Error();
        const length = response.headers.get("content-length");
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > 4096)) throw new Error();
        reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
        while (true) { controller.signal.throwIfAborted(); const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength; if (size > 4096) throw new Error(); chunks.push(part.value); }
        controller.signal.throwIfAborted();
        const result = schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
        if (path === "/versions") {
          const saved = referralRules.parse(result), supplied = referralRuleInput.parse(body);
          if (Object.keys(supplied).some(key => key !== "reason" && saved[key as keyof typeof saved] !== supplied[key as keyof typeof supplied])) throw new Error();
        }
        return result;
      })()]);
    } catch (error) { throw error instanceof ReferralRulesTransportError ? error : new ReferralRulesTransportError("unavailable", attempted); }
    finally { if (timer) clearTimeout(timer); controller.abort(); controller.signal.removeEventListener("abort", cancel); reader?.releaseLock(); }
  }
  return { get: () => run("", referralRules), createVersion: (input: unknown, requestId: unknown, confirm: unknown) => run("/versions", referralRules, input, requestId, confirm),
    preview: (input: unknown) => run("/preview", referralPreview, input) };
}
export const referralRulesTransport = createReferralRulesTransport();
