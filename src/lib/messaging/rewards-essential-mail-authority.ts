import "server-only";

import { Compute, GoogleAuth } from "google-auth-library";
import { z } from "zod";

type Environment = Readonly<Record<string, string | undefined>>;
type Dependencies = {
  environment?: () => Environment;
  tokenProvider?: (audience: string) => Promise<string>;
  fetcher?: typeof fetch;
};

export class RewardsEssentialMailAuthorityError extends Error {
  constructor() {
    super("Rewards essential mail authority is unavailable.");
    this.name = "RewardsEssentialMailAuthorityError";
  }
}

const uuid = z.uuid().length(36);
const email = z.email().max(254).refine(value => value === value.trim().toLowerCase());
const voucherSchema = z.object({
  id: uuid,
  code: z.string().length(10).regex(/^ACV-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/u),
  partnerName: z.string().min(1).max(200),
  offerTitle: z.string().min(1).max(200),
  terms: z.string().min(1).max(2_000),
}).strict();
const eligibleSchema = z.object({
  recipientId: uuid,
  email,
  recipientName: z.string().max(200),
  vouchers: z.array(voucherSchema).min(1).max(20).refine(vouchers =>
    new Set(vouchers.map(voucher => voucher.id.toLowerCase())).size === vouchers.length
    && new Set(vouchers.map(voucher => voucher.code)).size === vouchers.length),
}).strict();
const voucherIds = z.array(uuid).min(1).max(20)
  .refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length);
const providerMessageId = z.string().min(1).max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/u).refine(value => value === value.trim());
const settleSchema = z.discriminatedUnion("outcome", [
  z.object({ recipientId: uuid, voucherIds, outcome: z.literal("sent"), providerMessageId }).strict(),
  z.object({ recipientId: uuid, voucherIds, outcome: z.literal("blocked"), providerMessageId: z.null() }).strict(),
]);
const eligibleResponse = z.object({ contractVersion: z.literal(1), allowed: z.boolean() }).strict();
const settleResponse = z.object({ contractVersion: z.literal(1), settled: z.boolean() }).strict();

export type RewardsEssentialMailEligibleInput = z.infer<typeof eligibleSchema>;
export type RewardsEssentialMailSettleInput = z.infer<typeof settleSchema>;

const TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 1_024;
const auth = new GoogleAuth();
const STAGING_AUDIENCE = "https://accqui-rewards-api-staging-iri6v57qwq-nw.a.run.app";
const STAGING_CALLER = "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com";

async function adcToken(audience: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const client = await auth.getIdTokenClient(audience);
  signal.throwIfAborted();
  // Cloud Run's attached identity only. ADC can otherwise resolve a key file or
  // an impersonated client; neither may mint a token for this authority bridge.
  if (!(client.idTokenProvider instanceof Compute)) throw new RewardsEssentialMailAuthorityError();
  const authorization = (await client.getRequestHeaders()).get("authorization");
  signal.throwIfAborted();
  if (!authorization?.startsWith("Bearer ")) throw new RewardsEssentialMailAuthorityError();
  return authorization.slice(7);
}

function exactOrigin(value: string | undefined): URL {
  if (!value) throw new RewardsEssentialMailAuthorityError();
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.origin !== value || url.username || url.password) {
    throw new RewardsEssentialMailAuthorityError();
  }
  return url;
}

function serviceHostname(url: URL): string {
  const parts = url.hostname.split("---");
  if (parts.length === 1) return url.hostname;
  if (parts.length !== 2 || !/^[a-z][a-z0-9-]{0,62}$/u.test(parts[0])) {
    throw new RewardsEssentialMailAuthorityError();
  }
  return parts[1];
}

function configuration(env: Environment): { base: string; audience: string; caller?: string } {
  if (env.ACCQUI_PRODUCT_SURFACE !== "rewards" || env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE !== "rewards"
    || env.GOOGLE_CLOUD_PROJECT !== "accqui-rewards-production"
    || env.REWARDS_ESSENTIAL_MAIL_AUTHORITY_ENABLED !== "true"
    || env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED !== "true") throw new RewardsEssentialMailAuthorityError();
  const staging = env.ACCQUI_DEPLOYMENT_ENVIRONMENT === "staging";
  if (!staging && env.ACCQUI_DEPLOYMENT_ENVIRONMENT !== "production") throw new RewardsEssentialMailAuthorityError();
  // Authority-only staging runs beside platform-staging in its actual Cloud Run
  // project. It cannot borrow production SQL, tenant, caller or send controls.
  if (staging && (env.ACCQUI_PLATFORM_SQL_INSTANCE !== "accqui-rewards-production:europe-west2:accqui-platform-staging"
    || env.ACCQUI_PLATFORM_SQL_DATABASE !== "accqui_platform"
    || env.ACCQUI_PLATFORM_SQL_USER?.trim().replace(/\.gserviceaccount\.com$/u, "") !== "accqui-platform-runtime-stg@accqui-rewards-production.iam"
    || env.ACCQUI_REWARDS_IDENTITY_PLATFORM_PROJECT_ID !== "accqui-rewards-staging"
    || env.ACCQUI_REWARDS_IDENTITY_PLATFORM_TENANT_ID !== "Accqui-Rewards-Stg-xa37s"
    || env.REWARDS_ESSENTIAL_MAIL_ENABLED !== "false" || env.OUTBOX_ENABLED !== "false")) {
    throw new RewardsEssentialMailAuthorityError();
  }
  const audience = exactOrigin(env.REWARDS_PRIVATE_API_AUDIENCE);
  // Preserve production host admission; staging pins one known untagged service.
  if ((staging ? audience.origin !== STAGING_AUDIENCE
    : !/^accqui-rewards-api-production-[a-z0-9]+(?:\.[a-z0-9-]+\.run\.app|-[a-z0-9]+\.a\.run\.app)$/u.test(audience.hostname))
    || env.REWARDS_ESSENTIAL_MAIL_AUTHORITY_OIDC_AUDIENCE !== audience.origin) {
    throw new RewardsEssentialMailAuthorityError();
  }
  const configured = env.REWARDS_PRIVATE_API_ALLOWED_ORIGINS?.split(",").map(value => value.trim());
  if (!configured?.length || configured.length > 10 || (staging && configured.length !== 1)) throw new RewardsEssentialMailAuthorityError();
  const allowed = configured.map(exactOrigin);
  if (allowed.some(origin => serviceHostname(origin) !== audience.hostname)) throw new RewardsEssentialMailAuthorityError();
  const base = exactOrigin(env.REWARDS_API_BASE_URL);
  if (!allowed.some(origin => origin.origin === base.origin)) throw new RewardsEssentialMailAuthorityError();
  return { base: base.origin, audience: audience.origin, ...(staging ? { caller: STAGING_CALLER } : {}) };
}

function checkedToken(value: string, audience: string, caller?: string): string {
  if (typeof value !== "string" || value.length > 16_384 || value !== value.trim()
    || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(value)) {
    throw new RewardsEssentialMailAuthorityError();
  }
  const claims = JSON.parse(new TextDecoder("utf-8", { fatal: true })
    .decode(Buffer.from(value.split(".")[1], "base64url")));
  // Trusted SDK/ADC supplies the signed token. This checks binding, not its
  // signature; the API must verify Google's signature and exact web caller SA.
  if (!claims || Array.isArray(claims) || claims.aud !== audience
    || !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() / 1_000
    || !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss)
    || (caller !== undefined && (claims.email !== caller || claims.email_verified !== true))) {
    throw new RewardsEssentialMailAuthorityError();
  }
  return value;
}

function cancelBody(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const length = response.headers.get("content-length");
  if (!/^application\/json(?:\s*;|$)/iu.test(response.headers.get("content-type") ?? "") || !response.body
    || (length !== null && (!/^\d+$/u.test(length) || Number(length) > MAX_RESPONSE_BYTES))) {
    cancelBody(response);
    throw new RewardsEssentialMailAuthorityError();
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new RewardsEssentialMailAuthorityError();
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // Both strict replies have exactly two known scalar fields, hence one
    // comma. Refuse duplicate JSON keys before JSON.parse can discard them.
    if ((json.match(/,/gu)?.length ?? 0) !== 1) throw new RewardsEssentialMailAuthorityError();
    return JSON.parse(json);
  } finally {
    signal.removeEventListener("abort", cancel);
    // Untrusted stream cancellation must never hold up refusal/deadline.
    cancel();
    reader.releaseLock();
  }
}

/** Server-only authority bridge. Injected env/token/fetch are offline test seams.
 * Eligibility is checked afresh by the API against consent, contact and voucher
 * state. Settlement acknowledges a durable outcome; its API operation must be
 * idempotent. Neither method reads an outbox, sends mail or retries a provider. */
export function createRewardsEssentialMailAuthority(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  const tokenProvider = dependencies.tokenProvider;
  const fetcher = dependencies.fetcher ?? fetch;

  async function request<T>(input: unknown, inputSchema: z.ZodType<T>, path: "eligible" | "settle"): Promise<unknown> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new RewardsEssentialMailAuthorityError()); }, TIMEOUT_MS);
      });
      return await Promise.race([deadline, (async () => {
        const { base, audience, caller } = configuration(environment());
        // Parse/clone and serialize before ADC yields: later caller mutation
        // cannot change the destination, recipient or voucher snapshot.
        const body = JSON.stringify(inputSchema.parse(input));
        const target = `${base}/internal/rewards-essential-mail/${path}`;
        controller.signal.throwIfAborted();
        const credential = await (tokenProvider ? tokenProvider(audience) : adcToken(audience, controller.signal));
        const token = checkedToken(credential, audience, caller);
        controller.signal.throwIfAborted();
        const response = await fetcher(target, {
          method: "POST", credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
          headers: {
            accept: "application/json", "content-type": "application/json", "cache-control": "private, no-store",
            Authorization: `Bearer ${token}`, "X-Serverless-Authorization": `Bearer ${token}`,
          },
          body,
        });
        if (controller.signal.aborted || response.status !== 200 || response.redirected
          || (response.url && response.url !== target)) {
          cancelBody(response);
          throw new RewardsEssentialMailAuthorityError();
        }
        const result = await boundedJson(response, controller.signal);
        controller.signal.throwIfAborted();
        return result;
      })()]);
    } catch {
      // No input, token, SDK/body details, logging or retained cause.
      throw new RewardsEssentialMailAuthorityError();
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      controller.abort();
    }
  }

  return {
    async eligible(input: RewardsEssentialMailEligibleInput): Promise<boolean> {
      try {
        return eligibleResponse.parse(await request(input, eligibleSchema, "eligible")).allowed;
      } catch { throw new RewardsEssentialMailAuthorityError(); }
    },
    async settle(input: RewardsEssentialMailSettleInput): Promise<boolean> {
      try {
        return settleResponse.parse(await request(input, settleSchema, "settle")).settled;
      } catch { throw new RewardsEssentialMailAuthorityError(); }
    },
  };
}
