import "server-only";

import { z } from "zod";
import { createMarketingPermissionServiceFetch } from "./marketing-permission";
import type { MarketingEnvironment } from "./marketing-contract";
import { parseReturnReminderSelection, type ReturnReminderSelection, type ReturnReminderSnapshot } from "./rewards-return-reminders";

const uuid = z.string().uuid();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
export const reminderSourceRequestSchema = z.object({
  recipient: z.object({ memberId: uuid, uid: z.string().min(1).max(128) }).strict(),
  campaignId: uuid, campaignVersion: digest,
  source: z.object({ kind: z.enum(["saved_offer", "business_return"]), id: uuid, version: digest,
    partnerId: uuid, offerId: uuid, anchorAt: timestamp }).strict(),
}).strict();
export const reminderSourceResponseSchema = z.object({ contractVersion: z.literal(1),
  recipient: reminderSourceRequestSchema.shape.recipient,
  memberStatus: z.literal("active"), source: reminderSourceRequestSchema.shape.source.extend({ eligible: z.literal(true) }).strict(),
  offer: z.object({ id: uuid, partnerId: uuid, status: z.literal("available"), eligible: z.literal(true) }).strict(),
}).strict();
export type ReminderSourceRequest = z.infer<typeof reminderSourceRequestSchema>;
export type ReminderSourceResponse = z.infer<typeof reminderSourceResponseSchema>;

/** Reuses the existing full signed Google service transport. Parent adds this
 * exact path to its allowlist and mounts the authoritative API reader. No
 * member token, account creation, second ledger, direct Rewards DB or fallback.
 * Until that composition is present, the transport correctly refuses. */
export function createReturnReminderSourceReader(dependencies: {
  environment?: () => MarketingEnvironment;
  transport?: ReturnType<typeof createMarketingPermissionServiceFetch>;
} = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  return async (input: ReminderSourceRequest): Promise<ReminderSourceResponse | null> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const cancel = () => { void reader?.cancel().catch(() => {}); };
    controller.signal.addEventListener("abort", cancel, { once: true });
    try {
      const env = environment();
      if (env.REWARDS_RETURN_REMINDERS_ENABLED !== "true" || env.REWARDS_RETURN_REMINDER_SOURCE_ENABLED !== "true"
        || env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED !== "true" || env.REWARDS_MARKETING_PERMISSION_ENABLED !== "true") return null;
      const base = new URL(env.REWARDS_API_BASE_URL ?? "");
      if (base.protocol !== "https:" || base.origin !== env.REWARDS_API_BASE_URL || base.port || base.username || base.password) return null;
      const request = reminderSourceRequestSchema.parse(input);
      const target = `${base.origin}/internal/marketing/return-reminder-source`;
      return await Promise.race([new Promise<null>(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve(null); }, 5000);
      }), (async () => {
        const response = await (dependencies.transport ?? createMarketingPermissionServiceFetch({ environment }))(target, {
          method: "POST", headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify(request), credentials: "omit", redirect: "error", cache: "no-store", signal: controller.signal,
        });
        controller.signal.throwIfAborted();
        if (response.status !== 200 || response.redirected || (response.url && response.url !== target)
          || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) return null;
        const length = response.headers.get("content-length");
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > 2048)) return null;
        reader = response.body.getReader();
        const chunks: Uint8Array[] = []; let size = 0;
        while (true) {
          controller.signal.throwIfAborted();
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength; if (size > 2048) return null;
          chunks.push(part.value);
        }
        controller.signal.throwIfAborted();
        const result = reminderSourceResponseSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
        if (JSON.stringify(result.recipient) !== JSON.stringify(request.recipient)
          || JSON.stringify({ ...result.source, eligible: undefined }) !== JSON.stringify(request.source)
          || result.offer.id !== request.source.offerId || result.offer.partnerId !== request.source.partnerId) return null;
        return result;
      })()]);
    } catch { return null; }
    finally {
      if (timer) clearTimeout(timer);
      controller.abort(); controller.signal.removeEventListener("abort", cancel); reader?.releaseLock();
    }
  };
}

export function sourceRequest(selection: ReturnReminderSelection, snapshot: Pick<ReturnReminderSnapshot, "source">): ReminderSourceRequest {
  const ref = parseReturnReminderSelection(selection);
  return reminderSourceRequestSchema.parse({ recipient: ref.recipient, campaignId: ref.campaignId,
    campaignVersion: ref.campaignVersion, source: { ...ref.source, partnerId: snapshot.source.partnerId,
      offerId: snapshot.source.offerId, anchorAt: snapshot.source.anchorAt } });
}
