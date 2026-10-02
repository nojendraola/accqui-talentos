import "server-only";
import { headers } from "next/headers";
import { z } from "zod";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { rewardsApiBearerCredential, RewardsApiCredentialError } from "@/lib/rewards/api-credential";
import { isMemberConsentFlowEnabled } from "./consent-flow";
import {
  memberConsentChoicesSchema, memberConsentSnapshotSchema, memberConsentSaveInputSchema,
  type MemberConsentSaveInput, type MemberConsentSnapshot,
} from "./consent-contract";

export class MemberConsentTransportError extends Error {
  constructor(readonly code: "disabled" | "invalid" | "origin" | "authentication" | "refused" | "stale" | "unavailable") {
    super("Your choices could not be confirmed."); this.name = "MemberConsentTransportError";
  }
}
const savedSchema = z.object({ status: z.enum(["saved", "replayed"]), choices: memberConsentChoicesSchema }).strict();
type Dependencies = {
  enabled: () => boolean;
  origin: () => string;
  credential: () => Promise<string>;
  fetch: typeof rewardsApiFetch;
  actionOrigin: () => Promise<void>;
};

function apiOrigin(): string {
  try {
    const url = new URL(process.env.REWARDS_API_BASE_URL ?? "");
    const local = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new MemberConsentTransportError("unavailable"); }
}
async function actionOrigin(): Promise<void> {
  const incoming = await headers();
  const origin = incoming.get("origin");
  const host = incoming.get("x-forwarded-host")?.split(",")[0]?.trim() || incoming.get("host");
  try {
    if (!origin || !host || (incoming.get("sec-fetch-site") && incoming.get("sec-fetch-site") !== "same-origin")) throw new Error();
    const url = new URL(origin);
    const protocol = incoming.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (!["https:", "http:"].includes(url.protocol) || url.origin !== origin || url.host !== host || (protocol && url.protocol !== `${protocol}:`)) throw new Error();
  } catch { throw new MemberConsentTransportError("origin"); }
}
async function boundedJson(response: Response): Promise<unknown> {
  const max = 16_384;
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new MemberConsentTransportError("unavailable");
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > max) throw new Error();
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let at = 0;
    for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { await reader.cancel().catch(() => {}); throw new MemberConsentTransportError("unavailable"); }
}

/** Injection is for offline transport tests only; production uses pinned server dependencies. */
export function createMemberConsentTransport(dependencies: Dependencies) {
  async function request(path: string, input?: MemberConsentSaveInput): Promise<Response> {
    if (!dependencies.enabled()) throw new MemberConsentTransportError("disabled");
    let credential: string;
    try { credential = await dependencies.credential(); }
    catch (error) { throw new MemberConsentTransportError(error instanceof RewardsApiCredentialError && error.reason === "unauthenticated" ? "authentication" : "unavailable"); }
    let response: Response;
    try {
      const body = input ? { ...input.choices, documentSet: input.documentSet } : undefined;
      response = await dependencies.fetch(`${dependencies.origin()}/v1/member-consents${path}`, {
        method: input ? "PUT" : "GET",
        headers: { authorization: `Bearer ${credential}`, accept: "application/json", "cache-control": "private, no-store",
          ...(input ? { "content-type": "application/json", "idempotency-key": input.idempotencyKey } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
      });
    } catch { throw new MemberConsentTransportError("unavailable"); }
    if (!response.ok) throw new MemberConsentTransportError(response.status === 401 ? "authentication" : response.status === 403 ? "refused" : response.status === 409 ? "stale" : "unavailable");
    return response;
  }
  return {
    async snapshot(): Promise<MemberConsentSnapshot> {
      const parsed = memberConsentSnapshotSchema.safeParse(await boundedJson(await request("/me")));
      if (!parsed.success) throw new MemberConsentTransportError("unavailable");
      return parsed.data;
    },
    async save(raw: unknown) {
      if (!dependencies.enabled()) throw new MemberConsentTransportError("disabled");
      const parsed = memberConsentSaveInputSchema.safeParse(raw);
      if (!parsed.success) throw new MemberConsentTransportError("invalid");
      try { await dependencies.actionOrigin(); }
      catch (error) {
        throw error instanceof MemberConsentTransportError ? error : new MemberConsentTransportError("unavailable");
      }
      const saved = savedSchema.safeParse(await boundedJson(await request(`/${parsed.data.mode}`, parsed.data)));
      if (!saved.success) throw new MemberConsentTransportError("unavailable");
      // Success means the CURRENT state, including after replay, matches this
      // explicit choice. Never navigate on an uncertain or superseded result.
      if (saved.data.choices.marketingEmail !== parsed.data.choices.marketingEmail
        || (parsed.data.mode === "onboarding" && (!saved.data.choices.termsAccepted || !saved.data.choices.privacyAcknowledged))) throw new MemberConsentTransportError("stale");
      return saved.data;
    },
  };
}
const transport = createMemberConsentTransport({ enabled: isMemberConsentFlowEnabled, origin: apiOrigin, credential: rewardsApiBearerCredential, fetch: rewardsApiFetch, actionOrigin });
export const getMemberConsentSnapshot = transport.snapshot;
export const saveMemberConsents = transport.save;
