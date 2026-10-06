import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { requireRewardsSuperAdmin } from "./partner-access";
import { rewardsApiBearerCredential } from "./api-credential";
import { rewardsApiFetch } from "./private-api-transport";

type Environment = Readonly<Record<string, string | undefined>>;
const id = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const utc = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/).refine(value => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
});
const integer = (maximum: number) => z.number().int().min(1).max(maximum);
export const adminLoyaltyProgramSchema = z.object({
  programId: id, version: integer(2_147_483_647), partnerId: id,
  qualifyingOfferId: id, rewardOfferId: id, rewardOfferTermsDigest: digest,
  threshold: integer(1000), maxRewardsPerMember: integer(100), maxRewardsTotal: integer(1_000_000),
  rewardValiditySeconds: integer(31_536_000), startsAt: utc, endsAt: utc,
  terms: z.string().min(1).max(4000).refine(value => Boolean(value.trim()) && !/[\x00-\x1f]/.test(value)),
  enabled: z.boolean(), sourcePolicy: z.object({
    qualifyingActivity: z.literal("business_confirmed_club_benefit"), rewardActivities: z.literal("exclude_loyalty_issued_benefits"),
    refundOrRevocation: z.literal("block_unissued_rewards_and_further_stamps"),
    closure: z.literal("deny_activity_and_issue_preserve_history"), unknown: z.literal("deny"),
  }).strict(),
}).strict().refine(p => p.qualifyingOfferId !== p.rewardOfferId && p.startsAt < p.endsAt
  && p.threshold * p.maxRewardsPerMember <= 10_000 && p.maxRewardsPerMember <= p.maxRewardsTotal);
export type AdminLoyaltyProgram = z.infer<typeof adminLoyaltyProgramSchema>;

function canonical(value: unknown): string {
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
export function adminLoyaltyProgramDigest(program: AdminLoyaltyProgram): string {
  return createHash("sha256").update(canonical(adminLoyaltyProgramSchema.parse(program))).digest("hex");
}
const review = z.object({ id, reviewedAt: utc, validUntil: utc }).strict().refine(r => r.reviewedAt < r.validUntil);
export const adminLoyaltyPolicySchema = z.object({
  program: adminLoyaltyProgramSchema, termsDigest: digest, merchantReview: review,
  superAdminReview: review.nullable(), published: z.boolean(),
}).strict().refine(item => {
  try { return adminLoyaltyProgramDigest(item.program) === item.termsDigest && (!item.published || item.superAdminReview !== null); }
  catch { return false; }
});
const listSchema = z.object({ items: z.array(adminLoyaltyPolicySchema).max(100) }).strict().refine(data =>
  new Set(data.items.map(item => `${item.program.programId}:${item.program.version}`)).size === data.items.length);
const itemSchema = z.object({ item: adminLoyaltyPolicySchema }).strict();
export type AdminLoyaltyPolicy = z.infer<typeof adminLoyaltyPolicySchema>;
export const adminLoyaltyPinSchema = z.object({
  partnerId: id, programId: id, version: integer(2_147_483_647), termsDigest: digest,
  merchantReviewId: id, superAdminReviewId: id.nullable(), published: z.boolean(),
}).strict();
export type AdminLoyaltyPin = z.infer<typeof adminLoyaltyPinSchema>;
export type AdminLoyaltyOperation = "reviews" | "publish" | "revoke";
export type AdminLoyaltyActionState = {
  status: "idle" | "committed" | "error"; message: string; reloadRequired: boolean;
  operation?: AdminLoyaltyOperation;
};
export function adminLoyaltyPin(item: AdminLoyaltyPolicy): AdminLoyaltyPin {
  return { partnerId: item.program.partnerId, programId: item.program.programId, version: item.program.version,
    termsDigest: item.termsDigest, merchantReviewId: item.merchantReview.id,
    superAdminReviewId: item.superAdminReview?.id ?? null, published: item.published };
}
export function adminLoyaltyEnabled(env: Environment = process.env): boolean {
  return env.REWARDS_MERCHANT_LOYALTY_ENABLED === "true" && isSuperAdminOperationsEnabled(env)
    && env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED === "true" && env.ACCQUI_BROWSER_IDENTITY_MODE === "identity-platform"
    && env.ACCQUI_PRODUCT_SURFACE === "rewards" && env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE === "rewards";
}
/** Request-time display clock only, never approval authority. */
export function adminLoyaltyObservedAt(): number { return Date.now(); }
export class AdminLoyaltyError extends Error {
  constructor(readonly code: "disabled" | "forbidden" | "origin" | "invalid" | "conflict" | "unavailable", readonly attempted = false) {
    super("The loyalty operation could not be confirmed."); this.name = "AdminLoyaltyError";
  }
}

async function sameOrigin(): Promise<void> {
  const incoming = await headers();
  const origin = incoming.get("origin"), host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
  const protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
  try {
    const url = new URL(origin ?? "");
    if (!origin || !host || url.origin !== origin || url.host !== host || !["https:", "http:"].includes(url.protocol)
      || (protocol && url.protocol !== `${protocol}:`) || (incoming.get("sec-fetch-site") && incoming.get("sec-fetch-site") !== "same-origin")) throw new Error();
  } catch { throw new AdminLoyaltyError("origin"); }
}
function apiOrigin(env: Environment): string {
  try {
    const url = new URL(env.REWARDS_API_BASE_URL ?? "");
    if (url.origin !== env.REWARDS_API_BASE_URL || url.protocol !== "https:" || url.username || url.password || url.port) throw new Error();
    return url.origin;
  } catch { throw new AdminLoyaltyError("unavailable"); }
}

/** Every GET and POST resolves current identity, current exact SQL grant and
 * revocation-checked session. Only the shared private transport supplies IAM. */
export function createAdminLoyaltyTransport(dependencies: {
  environment?: () => Environment; identity?: typeof currentBrowserIdentity; authorize?: typeof requireRewardsSuperAdmin;
  credential?: typeof rewardsApiBearerCredential; actionOrigin?: () => Promise<void>; fetch?: typeof rewardsApiFetch; now?: () => number;
} = {}) {
  const environment = dependencies.environment ?? (() => process.env), now = dependencies.now ?? Date.now;
  async function authorize(signal: AbortSignal): Promise<string> {
    if (!adminLoyaltyEnabled(environment())) throw new AdminLoyaltyError("disabled");
    try {
      const identity = await (dependencies.identity ?? currentBrowserIdentity)();
      if (!identity.ok || identity.identity.mode !== "identity-platform" || identity.identity.assurance !== "identity-platform") throw new Error();
      const actor = await (dependencies.authorize ?? requireRewardsSuperAdmin)();
      if (!actor || actor.role !== "super_admin" || !actor.userId || actor.userId !== identity.identity.userId) throw new Error();
      const credential = await (dependencies.credential ?? rewardsApiBearerCredential)();
      if (!credential || /[\r\n]/.test(credential)) throw new Error();
      signal.throwIfAborted();
      if (!adminLoyaltyEnabled(environment())) throw new AdminLoyaltyError("disabled");
      return credential;
    } catch (error) { throw error instanceof AdminLoyaltyError ? error : new AdminLoyaltyError("forbidden"); }
  }
  async function bounded<T>(work: (signal: AbortSignal, markWrite: () => void) => Promise<T>): Promise<T> {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined; let attempted = false;
    try {
      return await Promise.race([work(controller.signal, () => { attempted = true; }), new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new AdminLoyaltyError("unavailable", attempted)); }, 10_000);
      })]);
    } catch (error) {
      throw error instanceof AdminLoyaltyError ? new AdminLoyaltyError(error.code, attempted) : new AdminLoyaltyError("unavailable", attempted);
    } finally { if (timer) clearTimeout(timer); controller.abort(); }
  }
  async function request<T>(path: "" | "/reviews" | "/publish" | "/revoke", schema: z.ZodType<T>, signal: AbortSignal,
    markWrite: () => void, body?: unknown): Promise<T> {
    const credential = await authorize(signal);
    const target = `${apiOrigin(environment())}/v1/web/admin/ops/loyalty${path}`;
    signal.throwIfAborted();
    if (path) markWrite();
    const response = await (dependencies.fetch ?? rewardsApiFetch)(target, {
      method: path ? "POST" : "GET", headers: { authorization: `Bearer ${credential}`, accept: "application/json",
        "cache-control": "private, no-store", ...(path ? { "content-type": "application/json" } : {}) },
      ...(path ? { body: JSON.stringify(body) } : {}), credentials: "omit", cache: "no-store", redirect: "error", signal,
    });
    signal.throwIfAborted();
    if (response.status === 401 || response.status === 403) throw new AdminLoyaltyError("forbidden");
    if (response.status === 409 || response.status === 404) throw new AdminLoyaltyError("conflict");
    if (response.status === 400) throw new AdminLoyaltyError("invalid");
    if (response.status !== 200 || response.redirected || (response.url && response.url !== target)
      || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new Error();
    const length = response.headers.get("content-length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > 1_048_576)) throw new Error();
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      while (true) {
        signal.throwIfAborted(); const part = await reader.read(); if (part.done) break;
        size += part.value.byteLength; if (size > 1_048_576) throw new Error(); chunks.push(part.value);
      }
      signal.throwIfAborted();
      return schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
    } finally { signal.removeEventListener("abort", cancel); void reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  return {
    list: () => bounded((signal, markWrite) => request("", listSchema, signal, markWrite)),
    mutate: (operation: unknown, inputPin: unknown, input: unknown) => bounded(async (signal, markWrite) => {
      // Gate and authority are checked even for malformed action requests.
      await authorize(signal);
      let op: AdminLoyaltyOperation, pin: AdminLoyaltyPin, change: { confirm: true; validUntil?: string };
      try {
        op = z.enum(["reviews", "publish", "revoke"]).parse(operation); pin = adminLoyaltyPinSchema.parse(inputPin);
        change = (op === "reviews" ? z.object({ confirm: z.literal(true), validUntil: utc }).strict()
          : z.object({ confirm: z.literal(true) }).strict()).parse(input);
        if (op === "reviews" && Date.parse(change.validUntil!) <= now()) throw new Error();
      } catch { throw new AdminLoyaltyError("invalid"); }
      await (dependencies.actionOrigin ?? sameOrigin)();
      const current = (await request("", listSchema, signal, markWrite)).items.find(item => item.program.programId === pin.programId && item.program.version === pin.version);
      if (!current || canonical(adminLoyaltyPin(current)) !== canonical(pin)) throw new AdminLoyaltyError("conflict");
      const activeReview = (r: AdminLoyaltyPolicy["superAdminReview"]) => r !== null && Date.parse(r.reviewedAt) <= now() && Date.parse(r.validUntil) > now();
      if (op === "publish" && (current.published || !current.program.enabled || Date.parse(current.program.startsAt) > now()
        || Date.parse(current.program.endsAt) <= now() || !activeReview(current.merchantReview) || !activeReview(current.superAdminReview))) throw new AdminLoyaltyError("conflict");
      if (op === "revoke" && !current.published) throw new AdminLoyaltyError("conflict");
      const body = { programId: pin.programId, version: pin.version, termsDigest: pin.termsDigest,
        ...(op === "reviews" ? { validUntil: change.validUntil } : {}) };
      const saved = (await request(`/${op}`, itemSchema, signal, markWrite, body)).item;
      if (canonical(saved.program) !== canonical(current.program) || saved.termsDigest !== pin.termsDigest
        || canonical(saved.merchantReview) !== canonical(current.merchantReview)
        || saved.published !== (op === "publish" ? true : op === "revoke" ? false : current.published)) throw new Error();
      if (op === "reviews") {
        if (!saved.superAdminReview || saved.superAdminReview.id === current.superAdminReview?.id
          || saved.superAdminReview.validUntil !== change.validUntil) throw new Error();
      } else if (canonical(saved.superAdminReview) !== canonical(current.superAdminReview)) throw new Error();
      return saved;
    }),
  };
}
export const adminLoyaltyTransport = createAdminLoyaltyTransport();
