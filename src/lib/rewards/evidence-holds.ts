import "server-only";
import { headers } from "next/headers";
import { z } from "zod";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { evidenceHoldsListSchema, evidenceHoldMutationSchema, evidenceHoldSchema, type EvidenceHoldMutation, type EvidenceHoldsList } from "./evidence-holds-contract";

type Environment = Readonly<Record<string, string | undefined>>;
/** Request-time display clock only; never a hold or deletion authority. */
export function evidenceHoldsObservedAt(): number { return Date.now(); }
export function evidenceHoldsEnabled(env: Environment = process.env): boolean {
  return env.REWARDS_EVIDENCE_HOLDS_ENABLED === "true"
    && env.REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED === "true"
    && env.ACCQUI_PRODUCT_SURFACE === "rewards" && env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE === "rewards";
}
export class EvidenceHoldTransportError extends Error {
  constructor(readonly code: "disabled" | "invalid" | "origin" | "forbidden" | "conflict" | "missing" | "unavailable") {
    super("The evidence hold operation could not be confirmed."); this.name = "EvidenceHoldTransportError";
  }
}
type Dependencies = { enabled: () => boolean; credential: () => Promise<string>; origin: () => string;
  actionOrigin: () => Promise<void>; fetch: typeof rewardsApiFetch; requestSignal?: () => AbortSignal };

function apiOrigin(): string {
  try {
    const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
    const local = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new EvidenceHoldTransportError("unavailable"); }
}
async function actionOrigin(): Promise<void> {
  const incoming = await headers();
  try {
    const origin = incoming.get("origin");
    const host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
    const protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (!origin || !host || (incoming.get("sec-fetch-site") && incoming.get("sec-fetch-site") !== "same-origin")) throw new Error();
    const url = new URL(origin);
    if (!/^(https:|http:)$/.test(url.protocol) || url.origin !== origin || url.host !== host || (protocol && url.protocol !== `${protocol}:`)) throw new Error();
  } catch { throw new EvidenceHoldTransportError("origin"); }
}
async function currentSuperAdminCredential(): Promise<string> {
  // Never use the React-cached workspace reader for a mutation. Every request
  // rechecks the current tenant-bound session and exact active Cloud SQL grant.
  await requireRewardsSuperAdmin();
  return rewardsApiBearerCredential();
}
async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new EvidenceHoldTransportError("unavailable");
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let onAbort: (() => void) | undefined;
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    signal.throwIfAborted();
    reader = response.body.getReader();
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new EvidenceHoldTransportError("unavailable"));
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
    while (true) {
      const part = await Promise.race([reader.read(), aborted]); if (part.done) break;
      size += part.value.byteLength; if (size > 128_000) throw new Error(); chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let at = 0;
    for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    // A hostile or stalled stream's cancel() can itself remain pending. Never
    // await it, and never expose stream/SDK diagnostics in the public result.
    try { void reader?.cancel().catch(() => {}); } catch { /* Best-effort only. */ }
    throw new EvidenceHoldTransportError("unavailable");
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
    try { reader?.releaseLock(); } catch { /* No diagnostic crosses the boundary. */ }
  }
}
const serviceHoldSchema = evidenceHoldSchema.extend({ status: z.enum(["active", "released"]), overdueReview: z.boolean() }).strict()
  .refine((hold) => hold.status === (hold.releasedAt === null ? "active" : "released") && (hold.releasedAt === null || hold.overdueReview === false));
const serviceListSchema = z.object({ holds: z.array(serviceHoldSchema).max(100) }).strict();
const mutationResultSchema = z.object({ ok: z.literal(true) }).strict();

/** Injection is for offline boundary tests. Runtime dependencies are pinned below. */
export function createEvidenceHoldsTransport(dependencies: Dependencies) {
  async function request(path: string, mutation?: EvidenceHoldMutation): Promise<{ response: Response; signal: AbortSignal }> {
    if (!dependencies.enabled()) throw new EvidenceHoldTransportError("disabled");
    let token: string;
    try { token = await dependencies.credential(); } catch { throw new EvidenceHoldTransportError("forbidden"); }
    if (!dependencies.enabled()) throw new EvidenceHoldTransportError("disabled");
    let response: Response;
    const signal = dependencies.requestSignal?.() ?? AbortSignal.timeout(10_000);
    try {
      const body = mutation?.operation === "place" ? { reason: mutation.reason, caseRef: mutation.caseRef, reviewAt: mutation.reviewAt }
        : mutation?.operation === "review" ? { reviewAt: mutation.reviewAt } : mutation ? {} : undefined;
      response = await dependencies.fetch(`${dependencies.origin()}/v1/web/admin/ops/evidence-holds${path}`, {
        method: mutation ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json",
          ...(mutation ? { "content-type": "application/json", "x-request-id": mutation.requestId } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store", redirect: "error", signal,
      });
    } catch { throw new EvidenceHoldTransportError("unavailable"); }
    if (response.status === 401 || response.status === 403) throw new EvidenceHoldTransportError("forbidden");
    if (response.status === 409) throw new EvidenceHoldTransportError("conflict");
    if (response.status === 404) throw new EvidenceHoldTransportError("missing");
    if (response.status === 503) {
      const failure = z.object({ code: z.string() }).safeParse(await boundedJson(response, signal));
      // The common web operations gate has an explicit documented refusal.
      // An unrecognised 503 cannot establish that a feature was switched off.
      throw new EvidenceHoldTransportError(failure.success && failure.data.code === "web_operations_unavailable" ? "disabled" : "unavailable");
    }
    if (!response.ok) throw new EvidenceHoldTransportError("unavailable");
    return { response, signal };
  }
  async function list(limit = 100): Promise<EvidenceHoldsList> {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new EvidenceHoldTransportError("invalid");
      const reply = await request(`?limit=${limit}`);
      const parsed = serviceListSchema.safeParse(await boundedJson(reply.response, reply.signal));
      if (!parsed.success) throw new EvidenceHoldTransportError("unavailable");
      const holds = parsed.data.holds.map((hold) => ({ id: hold.id, memberId: hold.memberId, evidenceId: hold.evidenceId, reason: hold.reason,
        owner: hold.owner, caseRef: hold.caseRef, createdAt: hold.createdAt, reviewAt: hold.reviewAt, releasedAt: hold.releasedAt }));
      // The API currently exposes a bounded list, not a total or next cursor.
      // Conservatively disclose possible truncation at the requested limit.
      return evidenceHoldsListSchema.parse({ holds, hasMore: holds.length === limit });
  }
  return {
    list,
    async mutate(raw: unknown) {
      if (!dependencies.enabled()) throw new EvidenceHoldTransportError("disabled");
      const parsed = evidenceHoldMutationSchema.safeParse(raw);
      if (!parsed.success) throw new EvidenceHoldTransportError("invalid");
      try { await dependencies.actionOrigin(); } catch (error) { throw error instanceof EvidenceHoldTransportError ? error : new EvidenceHoldTransportError("origin"); }
      const mutation = parsed.data;
      let path = `/${mutation.memberId}/${mutation.evidenceId}`;
      if (mutation.operation !== "place") path += `/${mutation.holdId}/${mutation.operation}`;
      const reply = await request(path, mutation);
      const saved = mutationResultSchema.safeParse(await boundedJson(reply.response, reply.signal));
      if (!saved.success) throw new EvidenceHoldTransportError("unavailable");
      // The current API acknowledges only this scoped, idempotent operation.
      // No returned hold, total or optimistic queue state is invented here.
      // The Server Action revalidates the authoritative register after success.
      return saved.data;
    },
  };
}
const transport = createEvidenceHoldsTransport({ enabled: evidenceHoldsEnabled, credential: currentSuperAdminCredential, origin: apiOrigin, actionOrigin, fetch: rewardsApiFetch });
export const listEvidenceHolds = transport.list;
export const mutateEvidenceHold = transport.mutate;
