import "server-only";

import { z } from "zod";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";
import { campaignAdminInputSchema, campaignInputsMatch, campaignPreviewStateSchema,
  type CampaignAdminInput, type CampaignAdminState } from "@/app/admin/rewards/campaigns/campaign-contract";
import { campaignDraft, requireRewardsCampaignConfiguration } from "@/lib/email/rewards-promotional-template";
import { enqueueBatch } from "@/lib/email/outbox";
import { MarketingBoundaryError, marketingEmail, type MarketingEnvironment } from "./marketing-contract";
import { createMarketingPermissionServiceFetch } from "./marketing-permission";
import { createRewardsCampaignProducer, type RewardsCampaignMemberRef, type RewardsCampaignRecipient } from "./rewards-campaign-producer";

const contactRef = campaignAdminInputSchema.pick({ memberId: true, uid: true }).strict();
const contactResponse = contactRef.extend({ contractVersion: z.literal(1), email: z.string().max(254),
  emailVerified: z.literal(true), disabled: z.literal(false) }).strict();
const CONTACT_TIMEOUT_MS = 5000;
const MAX_CONTACT_BYTES = 2048;
type ServiceTransport = ReturnType<typeof createMarketingPermissionServiceFetch>;

function requireContactConfiguration(env: MarketingEnvironment): URL {
  requireRewardsCampaignConfiguration(env, false);
  if (env.REWARDS_MARKETING_PERMISSION_ENABLED !== "true" || env.REWARDS_PRIVATE_API_TRANSPORT_ENABLED !== "true") throw new MarketingBoundaryError();
  const url = new URL(env.REWARDS_API_BASE_URL ?? "");
  if (url.origin !== env.REWARDS_API_BASE_URL || url.protocol !== "https:" || url.port || url.username || url.password) throw new MarketingBoundaryError();
  return url;
}

/** Reuses the FULL signed caller-OIDC marketing service transport, never the
 * member/session credential or public fallback. Main owns adding exactly
 * /internal/marketing/contact to that transport's existing path allowlist.
 * Until integrated, the unchanged default transport rejects before ADC/HTTP. */
export function createRewardsCampaignContactReader(dependencies: {
  environment?: () => MarketingEnvironment; transport?: ServiceTransport;
} = {}) {
  return async (input: RewardsCampaignMemberRef): Promise<RewardsCampaignRecipient> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const cancel = () => { void reader?.cancel().catch(() => {}); };
    controller.signal.addEventListener("abort", cancel, { once: true });
    try {
      const env = { ...(dependencies.environment ?? (() => process.env))() };
      const base = requireContactConfiguration(env);
      const ref = contactRef.parse(input);
      const target = `${base.origin}/internal/marketing/contact`;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new MarketingBoundaryError()); }, CONTACT_TIMEOUT_MS);
      });
      return await Promise.race([timeout, (async () => {
        const response = await (dependencies.transport ?? createMarketingPermissionServiceFetch({ environment: () => env }))(target, {
          method: "POST", headers: { accept: "application/json", "content-type": "application/json", "cache-control": "private, no-store" },
          body: JSON.stringify(ref), credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
        });
        controller.signal.throwIfAborted();
        if (response.status !== 200 || response.redirected || (response.url && response.url !== target)
          || !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "") || !response.body) throw new MarketingBoundaryError();
        const length = response.headers.get("content-length");
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_CONTACT_BYTES)) throw new MarketingBoundaryError();
        reader = response.body.getReader();
        const chunks: Uint8Array[] = []; let size = 0;
        while (true) {
          controller.signal.throwIfAborted();
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength;
          if (size > MAX_CONTACT_BYTES) throw new MarketingBoundaryError();
          chunks.push(part.value);
        }
        controller.signal.throwIfAborted();
        const contact = contactResponse.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
        if (contact.memberId !== ref.memberId || contact.uid !== ref.uid || marketingEmail(contact.email) !== contact.email) throw new MarketingBoundaryError();
        return contact;
      })()]);
    } catch { throw new MarketingBoundaryError(); }
    finally {
      if (timer) clearTimeout(timer);
      controller.abort(); controller.signal.removeEventListener("abort", cancel);
      reader?.releaseLock();
    }
  };
}

function formInput(form: FormData, enqueue: boolean): CampaignAdminInput | null {
  if (!(form instanceof FormData)) return null;
  const allowed = new Set(["memberId", "uid", "subject", "heading", "message", ...(enqueue ? ["confirmQueue"] : [])]);
  for (const name of form.keys()) {
    if (name.startsWith("$ACTION_")) continue;
    if (!allowed.has(name) || form.getAll(name).length !== 1) return null;
  }
  const parsed = campaignAdminInputSchema.safeParse(Object.fromEntries([...allowed].filter(key => key !== "confirmQueue").map(key => [key, form.get(key)])));
  if (!parsed.success) return null;
  try { campaignDraft({ subject: parsed.data.subject, heading: parsed.data.heading, message: parsed.data.message }); }
  catch { return null; }
  return parsed.data;
}
const failed = (message: string): CampaignAdminState => ({ status: "error", message });
const REFUSAL_MESSAGE = "A current verified contact, promotional consent, reviewed content and approved sending configuration are required. Nothing was queued.";

/** No trusted job/capability/actor fields are accepted from the browser. Each
 * command authorises afresh, the producer rechecks the session, and the final
 * outbox callback checks the same operator again immediately before the write. */
export function createRewardsCampaignAdmin(dependencies: {
  environment?: () => MarketingEnvironment;
  authorize?: typeof requireRewardsSuperAdmin;
  contactReader?: ReturnType<typeof createRewardsCampaignContactReader>;
  producerFactory?: typeof createRewardsCampaignProducer;
  enqueue?: typeof enqueueBatch;
} = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  async function actor() {
    const value = await (dependencies.authorize ?? requireRewardsSuperAdmin)();
    if (!value || value.role !== "super_admin" || typeof value.userId !== "string" || !value.userId || value.userId.length > 128) throw new Error();
    return value;
  }
  function configuration(sending: boolean) {
    const env = environment();
    if (!isSuperAdminOperationsEnabled(env)) throw new Error();
    requireContactConfiguration(env);
    requireRewardsCampaignConfiguration(env, sending);
  }
  function producer(userId: string) {
    return (dependencies.producerFactory ?? createRewardsCampaignProducer)({ environment,
      authorize: async () => {
        const current = await actor(); configuration(false);
        return current.userId === userId ? { surface: "rewards", capability: "promotional_email", kind: "operator", subject: current.userId } : null;
      },
      resolveRecipient: dependencies.contactReader ?? createRewardsCampaignContactReader({ environment }),
      enqueue: async args => {
        const current = await actor(); configuration(true);
        if (current.userId !== userId || args.createdBy !== current.userId) throw new Error();
        return (dependencies.enqueue ?? enqueueBatch)(args);
      },
    });
  }
  return {
    async workspace(): Promise<{ state: "ready"; previewEnabled: boolean; enqueueEnabled: boolean } | { state: "forbidden" }> {
      try { await actor(); } catch { return { state: "forbidden" }; }
      let previewEnabled = false, enqueueEnabled = false;
      try { configuration(false); previewEnabled = true; } catch { /* Closed configuration, local drafting only. */ }
      try { configuration(true); enqueueEnabled = true; } catch { /* Enqueue remains independently default-off. */ }
      return { state: "ready", previewEnabled, enqueueEnabled };
    },
    async preview(form: FormData): Promise<CampaignAdminState> {
      let current;
      try { current = await actor(); } catch { return failed("A current Rewards Super Admin session is required."); }
      const input = formInput(form, false);
      if (!input) return failed("Use exact member references and plain draft text: subject and heading up to 160 characters, message up to 2,000.");
      try { configuration(false); } catch { return failed("Campaign preview is switched off pending reviewed configuration. Nothing was queued."); }
      try {
        const result = await producer(current.userId).preview({ recipient: { memberId: input.memberId, uid: input.uid },
          draft: { subject: input.subject, heading: input.heading, message: input.message } });
        if (result.status !== "preview") return failed(REFUSAL_MESSAGE);
        // Do not serialize the server contact email, actor, SDK body or grant.
        return campaignPreviewStateSchema.parse({ status: "preview", message: "Preview ready. Nothing has been queued.", input,
          rendered: result.rendered, headers: result.headers, templateDigest: result.templateDigest,
          previewDigest: result.previewDigest, reviewed: result.reviewed });
      } catch { return failed(REFUSAL_MESSAGE); }
    },
    async enqueue(previous: unknown, form: FormData): Promise<CampaignAdminState> {
      let current;
      try { current = await actor(); } catch { return failed("A current Rewards Super Admin session is required."); }
      const input = formInput(form, true);
      const prior = campaignPreviewStateSchema.safeParse(previous);
      if (!input || !prior.success || !prior.data.reviewed || !campaignInputsMatch(input, prior.data.input)
        || form.get("confirmQueue") !== "on") return failed("Preview the current draft, then explicitly confirm queueing one recipient.");
      try { configuration(true); } catch { return failed("Explicit campaign queueing is switched off pending reviewed configuration. Nothing was queued."); }
      try {
        // Previous HTML, headers, reviewed boolean and hashes are NEVER a
        // permission lease: the producer re-resolves and re-renders everything.
        const result = await producer(current.userId).explicitSend({ recipient: { memberId: input.memberId, uid: input.uid },
          draft: { subject: input.subject, heading: input.heading, message: input.message }, previewDigest: prior.data.previewDigest, confirm: true });
        if (result.status === "refused" && result.code !== "campaign_enqueue_unavailable") return failed(REFUSAL_MESSAGE);
        if (result.status !== "queued" || result.count !== 1 || !z.uuid().safeParse(result.batchId).success) {
          return { status: "uncertain", message: "The queue outcome could not be confirmed. Check Messaging before trying again." };
        }
        return { status: "queued", batchId: result.batchId, count: 1, message: "One message queued. This does not confirm it was sent or delivered." };
      } catch { return { status: "uncertain", message: "The queue outcome could not be confirmed. Check Messaging before trying again." }; }
    },
  };
}

export const rewardsCampaignAdmin = createRewardsCampaignAdmin();
