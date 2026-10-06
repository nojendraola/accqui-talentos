import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { campaignDraft, requireRewardsCampaignConfiguration, RewardsCampaignPolicyError } from "@/lib/email/rewards-promotional-template";
import type { EnqueueBatchArgs } from "@/lib/email/outbox";
import { checkMarketingDispatch } from "./marketing-dispatch";
import { marketingEmail, type MarketingEnvironment } from "./marketing-contract";
import { createRewardsCampaignProducer } from "./rewards-campaign-producer";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const text = z.string().min(1).max(128).refine(value => value === value.trim() && !/[\x00-\x1f\x7f]/u.test(value));
const millis = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
const ref = z.object({ memberId: uuid, uid: text }).strict();
const sourceRef = z.object({ kind: z.enum(["saved_offer", "business_return"]), id: uuid, version: digest }).strict();
const selectionSchema = z.object({ recipient: ref, campaignId: uuid, campaignVersion: digest,
  source: sourceRef, slot: millis }).strict();
const limitsSchema = z.object({ minContactGapMillis: millis, memberWindowMillis: millis.positive(),
  maxPerMember: millis, contactWindowMillis: millis.positive(), maxPerContact: millis }).strict();
const timingSchema = limitsSchema.extend({ offsetsMillis: z.array(millis).min(1).max(100)
  .refine(values => values.every((value, index) => index === 0 || value > values[index - 1]!)),
  expiresAfterMillis: millis.positive(), queueDelayMillis: millis, maxSnapshotAgeMillis: millis.positive() }).strict();
const snapshotSchema = z.object({ contractVersion: z.literal(1), asOf: timestamp,
  recipient: ref.extend({ contractVersion: z.literal(1), email: z.string().max(254),
    emailVerified: z.literal(true), disabled: z.literal(false) }).strict(),
  memberStatus: z.enum(["active", "suspended", "closed"]),
  source: sourceRef.extend({ memberId: uuid, partnerId: uuid, offerId: uuid, anchorAt: timestamp,
    status: z.enum(["active", "cancelled", "closed"]), eligible: z.boolean() }).strict(),
  offer: z.object({ id: uuid, partnerId: uuid, status: z.enum(["available", "unavailable", "closed"]),
    eligible: z.boolean() }).strict(),
  campaign: z.object({ id: uuid, version: digest, partnerId: uuid, offerId: uuid,
    purpose: z.literal("promotional_email"), status: z.enum(["approved", "cancelled", "closed"]),
    reviewId: text, funding: z.object({ status: z.enum(["approved", "unavailable", "revoked"]), reviewId: text }).strict(),
    windowStartsAt: timestamp, windowEndsAt: timestamp, timing: timingSchema,
    draft: z.unknown().transform(value => campaignDraft(value)) }).strict(),
}).strict();

/** Only a trusted server source can establish review/funding/eligibility. These
 * DTO checks validate bindings, not the authority of whoever supplied the DTO.
 * No browser endpoint, member enumeration, visit authority or contact registry. */
export type ReturnReminderSelection = z.infer<typeof selectionSchema>;
export function parseReturnReminderSelection(input: unknown): ReturnReminderSelection { return selectionSchema.parse(input); }
export type ReturnReminderSnapshot = z.infer<typeof snapshotSchema>;
export type ReturnReminderLimits = z.infer<typeof limitsSchema>;
export type ReturnReminderCode = "reminder_disabled" | "reminder_input_invalid" | "reminder_source_unavailable"
  | "reminder_stale" | "reminder_revoked" | "reminder_offer_unavailable" | "reminder_campaign_unapproved"
  | "reminder_funding_unavailable" | "reminder_not_due" | "reminder_expired" | "reminder_cap_reached"
  | "reminder_claim_unavailable" | "reminder_claim_conflict" | "reminder_cancelled" | "reminder_suppressed";
type Producer = ReturnType<typeof createRewardsCampaignProducer>;
type ProducerRefusal = Extract<Awaited<ReturnType<Producer["explicitSend"]>>, { status: "refused" }>;
type Refused = { status: "refused"; code: ReturnReminderCode | ProducerRefusal["code"] };
export type ReturnReminderResult = Refused | { status: "queued" | "already_queued"; batchId: string; count: 1 }
  | { status: "busy" | "reconciliation_required" };

export type ReturnReminderClaim = Readonly<{ key: string; fingerprint: string; memberId: string;
  contactDigest: string; expiresAt: string; limits: ReturnReminderLimits }>;
export type ReturnReminderClaimResult = { status: "claimed"; token: string }
  | { status: "queued"; batchId: string; count: 1 }
  | { status: "busy" | "reconciliation_required" }
  | { status: "refused"; code: "reminder_cap_reached" | "reminder_claim_conflict" | "reminder_cancelled" | "reminder_revoked" | "reminder_expired" };
export interface ReturnReminderRepository {
  /** Atomic, durable uniqueness + global member/contact reservations. Never
   * steal/release a claim by age: a crash or lost response needs reconciliation. */
  claim(input: ReturnReminderClaim): Promise<ReturnReminderClaimResult>;
  /** Enqueue one existing promotional outbox row and settle the claim in ONE
   * short transaction. Reuse messaging_enqueue_batch; never send a provider. */
  enqueue(input: { key: string; token: string; args: EnqueueBatchArgs; scheduledFor: string;
    dispatchSelection?: ReturnReminderSelection }):
    Promise<{ status: "queued"; batchId: string; count: 1 } | { status: "refused"; code: "reminder_suppressed" | "reminder_expired" }>;
  /** Only called when it is certain enqueue was never attempted. Terminal for
   * this due key, including after renewed consent or cancellation reversal. */
  refuse(input: { key: string; token: string }): Promise<void>;
}

class ReminderRefusal extends Error {
  constructor(readonly code: ReturnReminderCode) { super("Return reminder is not permitted."); }
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function deny(code: ReturnReminderCode): never { throw new ReminderRefusal(code); }

/** Explicit offsets from a server-owned saved-offer/approved-return anchor.
 * Each slot is one occurrence, bounded by the approved half-open window. No
 * implicit recurrence, catch-up schedule, timezone or commercial default. */
export function planReturnReminder(selectionInput: unknown, snapshotInput: unknown, now: Date, phase: "admission" | "dispatch" = "admission") {
  const selection = selectionSchema.parse(selectionInput);
  const snapshot = snapshotSchema.parse(snapshotInput);
  const { source, campaign, recipient, offer } = snapshot;
  const clock = now.getTime();
  if (!Number.isFinite(clock)) deny("reminder_source_unavailable");
  if (recipient.memberId !== selection.recipient.memberId || recipient.uid !== selection.recipient.uid
    || source.memberId !== recipient.memberId || source.kind !== selection.source.kind || source.id !== selection.source.id
    || source.version !== selection.source.version || campaign.id !== selection.campaignId || campaign.version !== selection.campaignVersion
    || source.partnerId !== campaign.partnerId || source.offerId !== campaign.offerId
    || offer.id !== source.offerId || offer.partnerId !== source.partnerId) deny("reminder_stale");
  const age = clock - Date.parse(snapshot.asOf);
  if (age < 0 || age > campaign.timing.maxSnapshotAgeMillis) deny("reminder_stale");
  if (snapshot.memberStatus !== "active" || source.status !== "active" || !source.eligible) deny("reminder_revoked");
  if (campaign.status !== "approved") deny("reminder_campaign_unapproved");
  if (campaign.funding.status !== "approved") deny("reminder_funding_unavailable");
  if (offer.status !== "available" || !offer.eligible) deny("reminder_offer_unavailable");
  const start = Date.parse(campaign.windowStartsAt), end = Date.parse(campaign.windowEndsAt);
  const anchor = Date.parse(source.anchorAt), offset = campaign.timing.offsetsMillis[selection.slot];
  if (end <= start || offset === undefined || anchor > clock) deny("reminder_input_invalid");
  const due = Math.max(start, anchor + offset);
  const expires = Math.min(end, due + campaign.timing.expiresAfterMillis);
  const scheduled = clock + (phase === "admission" ? campaign.timing.queueDelayMillis : 0);
  if (![due, expires, scheduled].every(value => Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15)) deny("reminder_input_invalid");
  if (clock < due) deny("reminder_not_due");
  if (clock >= expires || scheduled >= expires) deny("reminder_expired");
  const email = marketingEmail(recipient.email);
  if (email !== recipient.email || recipient.uid !== recipient.uid.trim()) deny("reminder_input_invalid");
  // Contact/UID changes cannot mint a new occurrence key; same slot cannot be
  // replayed under a different binding. PII stays out of results and keys.
  const key = hash(JSON.stringify({ memberId: recipient.memberId, campaignId: campaign.id, campaignVersion: campaign.version,
    source: selection.source, slot: selection.slot }));
  const contactDigest = hash(email);
  const fingerprint = hash(JSON.stringify({ key, recipient: { memberId: recipient.memberId, uidDigest: hash(recipient.uid), contactDigest },
    source, campaign, offer }));
  return { selection, snapshot, key, fingerprint, contactDigest, dueAt: new Date(due).toISOString(),
    expiresAt: new Date(expires).toISOString(), scheduledFor: new Date(scheduled).toISOString(),
    limits: limitsSchema.parse({ minContactGapMillis: campaign.timing.minContactGapMillis,
      memberWindowMillis: campaign.timing.memberWindowMillis, maxPerMember: campaign.timing.maxPerMember,
      contactWindowMillis: campaign.timing.contactWindowMillis, maxPerContact: campaign.timing.maxPerContact }) };
}

type ProducerDependencies = NonNullable<Parameters<typeof createRewardsCampaignProducer>[0]>;
type Dependencies = { environment?: () => MarketingEnvironment; now?: () => Date;
  /** Parent authorizes the exact scheduled invoker and resolves existing GCP
   * membership/contact and approved saved/return source; null always denies. */
  authorize?: ProducerDependencies["authorize"];
  readCurrent?: (selection: ReturnReminderSelection) => Promise<unknown>;
  repository?: ReturnReminderRepository;
  checkDispatch?: ProducerDependencies["checkDispatch"];
  readOverride?: ProducerDependencies["readOverride"] };

/** Queued/provider-accepted/delivered are distinct. Dispatch reuses this plan
 * through marketing-dispatch; missing current source authority denies delivery. */
export function createRewardsReturnReminders(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? (() => process.env);
  const now = dependencies.now ?? (() => new Date());
  function gate() {
    const env = environment();
    if (env.REWARDS_RETURN_REMINDERS_ENABLED !== "true") deny("reminder_disabled");
    requireRewardsCampaignConfiguration(env, true); // Actual checked-in policy still denies.
  }
  async function current(selection: ReturnReminderSelection) {
    gate();
    const snapshot = await dependencies.readCurrent?.(structuredClone(selection));
    gate();
    if (!snapshot) deny("reminder_source_unavailable");
    return planReturnReminder(selection, snapshot, now());
  }
  const refusal = (error: unknown): Refused => ({ status: "refused", code: error instanceof ReminderRefusal || error instanceof RewardsCampaignPolicyError
    ? error.code : "reminder_source_unavailable" });
  return {
    /** Called only by parent's authenticated scheduled invoker, one exact
     * server-selected due item at a time. Default construction performs no I/O. */
    async runDue(input: unknown): Promise<ReturnReminderResult> {
      let claim: { key: string; token: string } | undefined;
      let enqueueAttempted = false;
      let enqueueRefusal: Refused | undefined;
      let currentRefusal: Refused | undefined;
      try {
        gate();
        const parsed = selectionSchema.safeParse(input);
        if (!parsed.success) return { status: "refused", code: "reminder_input_invalid" };
        const authority = await dependencies.authorize?.();
        if (!authority || authority.kind !== "job" || authority.surface !== "rewards" || authority.capability !== "promotional_email"
          || !text.safeParse(authority.subject).success) return { status: "refused", code: "campaign_authority_unavailable" };
        const plan = await current(parsed.data);
        const repository = dependencies.repository;
        if (!repository) deny("reminder_claim_unavailable");
        async function unchanged() {
          const fresh = await current(plan.selection);
          if (fresh.fingerprint !== plan.fingerprint) deny("reminder_stale");
          return fresh;
        }
        const producer = createRewardsCampaignProducer({ environment,
          authorize: async () => {
            const authority = await dependencies.authorize?.();
            return authority?.kind === "job" ? authority : null;
          }, readOverride: dependencies.readOverride, checkDispatch: dependencies.checkDispatch,
          resolveRecipient: async () => {
            try { return (await unchanged()).snapshot.recipient; }
            catch (error) { currentRefusal = refusal(error); return null; }
          },
          enqueue: async args => {
            try {
              const fresh = await unchanged();
              // This read follows the final awaited campaign/offer/contact read.
              // Use the existing current consent + double suppression check.
              const row = args.recipients[0]!;
              const decision = await (dependencies.checkDispatch ?? checkMarketingDispatch)({ id: plan.key,
                templateKey: args.templateKey, toEmail: row.to, vars: row.vars,
                entityType: row.entityType ?? null, entityId: row.entityId ?? null, attempts: 0 });
              if (!decision.allowed) { enqueueRefusal = { status: "refused", code: decision.code }; throw new Error(); }
              gate();
              // Permission read cannot extend the approved expiry/freshness.
              const final = planReturnReminder(plan.selection, fresh.snapshot, now());
              enqueueAttempted = true;
              const result = await repository!.enqueue({ ...claim!, args, scheduledFor: final.scheduledFor,
                dispatchSelection: final.selection });
              if (result.status === "refused") { enqueueRefusal = result; throw new Error(); }
              if (result.count !== 1 || !uuid.safeParse(result.batchId).success) throw new Error();
              return { batchId: result.batchId, count: result.count };
            } catch (error) {
              if (error instanceof ReminderRefusal) enqueueRefusal = refusal(error);
              throw error;
            }
          },
        });
        const preview = await producer.preview({ recipient: plan.selection.recipient, draft: plan.snapshot.campaign.draft });
        if (preview.status === "refused") return currentRefusal ?? preview;
        if (!preview.reviewed) return { status: "refused", code: "campaign_template_unreviewed" };
        await unchanged();
        let claimed: ReturnReminderClaimResult;
        try { claimed = await repository.claim({ key: plan.key, fingerprint: plan.fingerprint,
          memberId: plan.selection.recipient.memberId, contactDigest: plan.contactDigest, expiresAt: plan.expiresAt, limits: plan.limits }); }
        catch { return { status: "reconciliation_required" }; }
        if (claimed.status === "queued") {
          if (claimed.count !== 1 || !uuid.safeParse(claimed.batchId).success) return { status: "reconciliation_required" };
          return { ...claimed, status: "already_queued" };
        }
        if (claimed.status !== "claimed") return claimed;
        claim = { key: plan.key, token: uuid.parse(claimed.token) };
        const result = await producer.explicitSend({ recipient: plan.selection.recipient, draft: plan.snapshot.campaign.draft,
          previewDigest: preview.previewDigest, confirm: true });
        if (result.status === "queued") return { ...result, count: 1 };
        if (enqueueAttempted && !enqueueRefusal) return { status: "reconciliation_required" };
        const denied = enqueueRefusal ?? currentRefusal ?? result;
        if (!enqueueAttempted) await repository.refuse(claim);
        return denied;
      } catch (error) {
        if (claim) {
          if (enqueueAttempted) return { status: "reconciliation_required" };
          try { await dependencies.repository!.refuse(claim); }
          catch { return { status: "reconciliation_required" }; }
        }
        return refusal(error);
      }
    },
  };
}
