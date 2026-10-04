import "server-only";
import { headers } from "next/headers";
import { z } from "zod";
import { requireRewardsSuperAdmin } from "./partner-access";
import { rewardsApiBearerCredential, RewardsApiCredentialError } from "./api-credential";
import { rewardsApiFetch } from "./private-api-transport";
import { caseKind, caseMutationSchema, caseUuid, challengeSchema, isAdminCaseMutation, privacyCaseSchema, privacySummarySchema,
  type CaseMutation, type EvidenceCaseKind } from "./evidence-cases-contract";

type Environment = Readonly<Record<string, string | undefined>>;
export function evidenceCasesEnabled(kind: EvidenceCaseKind, admin = false, env: Environment = process.env): boolean {
  return env[kind === "privacy" ? "REWARDS_PRIVACY_CASES_ENABLED" : "REWARDS_RENT_CHALLENGES_ENABLED"] === "true"
    && env.ACCQUI_PRODUCT_SURFACE === "rewards" && env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE === "rewards"
    && (!admin || env.REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED === "true");
}
export class EvidenceCasesError extends Error {
  constructor(readonly code: "disabled" | "invalid" | "origin" | "forbidden" | "conflict" | "missing" | "unavailable") {
    super("The case service could not confirm this request."); this.name = "EvidenceCasesError";
  }
}
function apiOrigin(): string {
  try {
    const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
    const local = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new EvidenceCasesError("unavailable"); }
}
export async function requireCaseActionOrigin(): Promise<void> {
  try {
    const incoming = await headers();
    const origin = incoming.get("origin"), host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
    const protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const url = new URL(origin ?? "");
    if (!origin || !host || !/^(http:|https:)$/.test(url.protocol) || url.origin !== origin || url.host !== host
      || (protocol && url.protocol !== `${protocol}:`) || (incoming.get("sec-fetch-site") && incoming.get("sec-fetch-site") !== "same-origin")) throw new Error();
  } catch { throw new EvidenceCasesError("origin"); }
}
async function credential(admin: boolean): Promise<string> {
  // Always fresh, never the cached layout reader; no browser bearer or actor fields.
  if (admin) { try { await requireRewardsSuperAdmin(); } catch { throw new EvidenceCasesError("forbidden"); } }
  try { return await rewardsApiBearerCredential(); }
  catch (error) { throw new EvidenceCasesError(error instanceof RewardsApiCredentialError && error.reason === "unauthenticated" ? "forbidden" : "unavailable"); }
}
async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) throw new EvidenceCasesError("unavailable");
  const reader = response.body.getReader(); let onAbort: (() => void) | undefined;
  try {
    signal.throwIfAborted();
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new EvidenceCasesError("unavailable")); signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const part = await Promise.race([reader.read(), aborted]); if (part.done) break;
      size += part.value.byteLength; if (size > 256_000) throw new Error(); chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    try { void reader.cancel().catch(() => {}); } catch { /* Never await hostile cancellation. */ }
    throw new EvidenceCasesError("unavailable");
  } finally { if (onAbort) signal.removeEventListener("abort", onAbort); try { reader.releaseLock(); } catch { /* Sanitised boundary. */ } }
}
const privacyList = z.object({ items: z.array(privacySummarySchema).max(25) }).strict();
const challengeList = z.object({ items: z.array(challengeSchema).max(25), nextCursor: caseUuid.optional() }).strict();
type Dependencies = { enabled: (kind: EvidenceCaseKind, admin: boolean) => boolean; credential: (admin: boolean) => Promise<string>;
  origin: () => string; actionOrigin: () => Promise<void>; fetch: typeof rewardsApiFetch; signal?: () => AbortSignal };
const id = (value: unknown) => { const parsed = caseUuid.safeParse(value); if (!parsed.success) throw new EvidenceCasesError("invalid"); return parsed.data; };

/** Offline test seam; deployed exports use the existing GCP/IAM transport only. */
export function createEvidenceCasesTransport(deps: Dependencies) {
  async function request(kind: EvidenceCaseKind, admin: boolean, path: string, mutation?: { requestId: string; body: object }) {
    if (!deps.enabled(kind, admin)) throw new EvidenceCasesError("disabled");
    const token = await deps.credential(admin);
    if (!deps.enabled(kind, admin)) throw new EvidenceCasesError("disabled");
    const signal = deps.signal?.() ?? AbortSignal.timeout(10_000);
    let response: Response;
    try {
      const url = `${deps.origin()}${admin ? "/v1/web/admin/ops" : "/v1"}/${kind === "privacy" ? "privacy-cases" : "rent-challenges"}${path}`;
      response = await deps.fetch(url, { method: mutation ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json", "cache-control": "private, no-store",
        ...(mutation ? { "content-type": "application/json", "x-request-id": mutation.requestId } : {}) },
        ...(mutation ? { body: JSON.stringify(mutation.body) } : {}), cache: "no-store", redirect: "error", signal });
      if (response.redirected || (response.url && new URL(response.url).origin !== new URL(url).origin)) throw new Error();
    } catch { throw new EvidenceCasesError("unavailable"); }
    if (response.status === 401 || response.status === 403) throw new EvidenceCasesError("forbidden");
    if (response.status === 400) throw new EvidenceCasesError("invalid");
    if (response.status === 404) throw new EvidenceCasesError("missing");
    if (response.status === 409) throw new EvidenceCasesError("conflict");
    if (response.status !== (mutation && path === "" ? 201 : 200)) throw new EvidenceCasesError("unavailable");
    return boundedJson(response, signal);
  }
  async function readPrivacy(evidenceId: string, caseId: string, memberId?: string) {
    evidenceId = id(evidenceId); caseId = id(caseId); memberId = memberId === undefined ? undefined : id(memberId);
    const result = z.object({ item: privacyCaseSchema }).strict().safeParse(await request("privacy", memberId !== undefined,
      `/${memberId ? `${memberId}/` : ""}${evidenceId}/${caseId}`));
    if (!result.success || result.data.item.id !== caseId || result.data.item.evidenceId !== evidenceId
      || (memberId && result.data.item.memberId !== memberId)) throw new EvidenceCasesError("unavailable");
    return result.data.item;
  }
  async function readChallenge(caseId: string, binding?: { memberId: string; evidenceId: string }) {
    caseId = id(caseId);
    const memberId = binding ? id(binding.memberId) : undefined, evidenceId = binding ? id(binding.evidenceId) : undefined;
    const result = z.object({ item: challengeSchema }).strict().safeParse(await request("challenge", binding !== undefined,
      `/${binding ? `${memberId}/${evidenceId}/` : ""}${caseId}`));
    if (!result.success || result.data.item.id !== caseId || (binding && (result.data.item.memberId !== memberId || result.data.item.evidenceId !== evidenceId))) throw new EvidenceCasesError("unavailable");
    return result.data.item;
  }
  return {
    readPrivacy, readChallenge,
    async listPrivacy(memberId?: string) {
      memberId = memberId === undefined ? undefined : id(memberId);
      const parsed = privacyList.safeParse(await request("privacy", memberId !== undefined, `?limit=25${memberId ? `&memberId=${memberId}` : ""}`));
      if (!parsed.success || (memberId && parsed.data.items.some((item) => item.memberId !== memberId))) throw new EvidenceCasesError("unavailable");
      return parsed.data;
    },
    async listChallenges(admin = false, cursor?: string) {
      const parsed = challengeList.safeParse(await request("challenge", admin, `?limit=25${cursor === undefined ? "" : `&cursor=${id(cursor)}`}`));
      if (!parsed.success) throw new EvidenceCasesError("unavailable"); return parsed.data;
    },
    async mutate(raw: unknown, replay = false) {
      const parsed = caseMutationSchema.safeParse(raw); if (!parsed.success) throw new EvidenceCasesError("invalid");
      const m: CaseMutation = parsed.data, kind = caseKind(m), admin = isAdminCaseMutation(m);
      if (!deps.enabled(kind, admin)) throw new EvidenceCasesError("disabled");
      await deps.actionOrigin();
      // Rent's current API has no atomic revision field. This catches known stale
      // views, not races. Uncertain retries must reach API idempotency unchanged.
      if (m.operation === "challenge_transition" && !replay) {
        const current = await readChallenge(m.caseId, m);
        if (current.updatedAt !== m.expectedUpdatedAt) throw new EvidenceCasesError("conflict");
      }
      let path = ""; let body: object;
      if (m.operation === "privacy_request") body = { evidenceId: m.evidenceId, category: m.category, requestReference: m.requestReference };
      else if (m.operation === "privacy_response") { path = `/${m.evidenceId}/${m.caseId}/response`; body = { expectedRevision: m.expectedRevision, action: m.action, requestReference: m.requestReference }; }
      else if (m.operation === "privacy_assessment") { path = `/${m.memberId}/${m.evidenceId}/${m.caseId}/assessment`; body = { expectedRevision: m.expectedRevision, decision: m.decision, category: m.category, reasonCode: m.reasonCode, reasonReference: m.reasonReference, requestReference: m.requestReference }; }
      else if (m.operation === "challenge_open") body = { evidenceId: m.evidenceId, explanation: m.explanation };
      else { path = `/${m.memberId}/${m.evidenceId}/${m.caseId}/transition`; body = { action: m.action, explanation: m.explanation, ...(m.disposition ? { disposition: m.disposition } : {}) }; }
      const rawResult = await request(kind, admin, path, { requestId: m.requestId, body });
      const result = (kind === "privacy" ? z.object({ item: privacyCaseSchema }).strict() : z.object({ item: challengeSchema }).strict()).safeParse(rawResult);
      if (!result.success) throw new EvidenceCasesError("unavailable");
      const item = result.data.item;
      if (item.evidenceId !== m.evidenceId || ("caseId" in m && item.id !== m.caseId) || ("memberId" in m && item.memberId !== m.memberId)) throw new EvidenceCasesError("unavailable");
      if (m.operation === "privacy_request" && (!("events" in item) || item.requestId !== m.requestId || item.requestReference !== m.requestReference || item.category !== m.category)) throw new EvidenceCasesError("unavailable");
      if ((m.operation === "privacy_response" || m.operation === "privacy_assessment") && (!("events" in item) || !item.events.some((event) => event.requestId === m.requestId
        && event.expectedRevision === m.expectedRevision && event.requestReference === m.requestReference
        && (m.operation === "privacy_response" ? event.action === m.action : event.action === m.decision && event.category === m.category && event.reasonCode === m.reasonCode && event.reasonReference === m.reasonReference)))) throw new EvidenceCasesError("unavailable");
      if (m.operation === "challenge_open" && (!("explanation" in item) || item.explanation !== m.explanation)) throw new EvidenceCasesError("unavailable");
      return item;
    },
  };
}
export const evidenceCasesTransport = createEvidenceCasesTransport({ enabled: evidenceCasesEnabled, credential, origin: apiOrigin, actionOrigin: requireCaseActionOrigin, fetch: rewardsApiFetch });
