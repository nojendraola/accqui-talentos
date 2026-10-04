import { z } from "zod";

const digestSchema = z.string().length(64).regex(/^[0-9a-f]{64}$/);
const boundedText = (max: number) => z.string().min(1).max(max).refine(
  (value) => value.trim() === value && !/[\x00-\x1f\x7f]/.test(value),
);
const documentFields = {
  version: boundedText(100),
  sha256: digestSchema,
  // Display text is mapped by the server from its approved manifest. This
  // contract neither invents a manifest nor decides which version is approved.
  title: boundedText(120),
};
const documentSchema = z.discriminatedUnion("purpose", [
  z.object({ ...documentFields, purpose: z.literal("terms_acceptance"), href: z.literal("/terms") }).strict(),
  z.object({ ...documentFields, purpose: z.literal("privacy_acknowledgement"), href: z.literal("/privacy") }).strict(),
  z.object({ ...documentFields, purpose: z.literal("promotional_email"), href: z.literal("/legal/marketing") }).strict(),
]);

export const memberConsentChoicesSchema = z.object({
  termsAccepted: z.boolean(),
  privacyAcknowledged: z.boolean(),
  marketingEmail: z.boolean(),
}).strict();
export type MemberConsentChoices = z.infer<typeof memberConsentChoicesSchema>;

// Reject hidden ownership fields/accessors too, before a schema reads values.
// The public boundary is plain JSON, not class instances or inherited metadata.
function plainData(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  if (Object.getPrototypeOf(value) !== (Array.isArray(value) ? Array.prototype : Object.prototype)
    && Object.getPrototypeOf(value) !== null) return false;
  return Reflect.ownKeys(value).every((key) => {
    if (Array.isArray(value) && key === "length") return true;
    if (Array.isArray(value) && (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key))) return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && descriptor?.enumerable === true
      && Object.hasOwn(descriptor, "value") && plainData(descriptor.value);
  });
}

const snapshotShape = z.object({
  status: z.literal("available"),
  documentSet: digestSchema,
  documents: z.array(documentSchema).length(3).refine(
    (documents) => new Set(documents.map((document) => document.purpose)).size === 3,
  ),
  choices: memberConsentChoicesSchema,
}).strict();

export const memberConsentSnapshotSchema = z.unknown().transform((value, context) => {
  try {
    if (plainData(value)) return value;
  } catch { /* Malformed/cyclic input is unavailable, never partially projected. */ }
  context.addIssue({ code: "custom", message: "Invalid consent snapshot." });
  return z.NEVER;
}).pipe(snapshotShape);
export type MemberConsentSnapshot = z.infer<typeof memberConsentSnapshotSchema>;
export type MemberConsentMode = "onboarding" | "preferences";

export function parseMemberConsentSnapshot(value: unknown): MemberConsentSnapshot | null {
  const parsed = memberConsentSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const memberConsentSaveInputSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("onboarding"), documentSet: digestSchema, idempotencyKey: z.uuid(),
    choices: z.object({ termsAccepted: z.literal(true), privacyAcknowledged: z.literal(true), marketingEmail: z.boolean() }).strict(),
  }).strict(),
  z.object({
    mode: z.literal("preferences"), documentSet: digestSchema, idempotencyKey: z.uuid(),
    choices: z.object({ marketingEmail: z.boolean() }).strict(),
  }).strict(),
]);
export type MemberConsentSaveInput = z.infer<typeof memberConsentSaveInputSchema>;

export function initialMemberConsentDraft(mode: MemberConsentMode, snapshot: MemberConsentSnapshot) {
  return {
    choices: {
      termsAccepted: mode === "preferences" && snapshot.choices.termsAccepted,
      privacyAcknowledged: mode === "preferences" && snapshot.choices.privacyAcknowledged,
      marketingEmail: mode === "preferences" && snapshot.choices.marketingEmail,
    },
    // Unticking a fresh onboarding UI must not silently withdraw a saved grant.
    marketingDecisionRequired: mode === "onboarding" && snapshot.choices.marketingEmail,
    marketingDecisionMade: mode === "preferences",
  };
}

export function memberConsentPayload(
  mode: MemberConsentMode, documentSet: string, choices: MemberConsentChoices,
) {
  return mode === "onboarding"
    ? { mode, documentSet, choices: { termsAccepted: choices.termsAccepted, privacyAcknowledged: choices.privacyAcknowledged, marketingEmail: choices.marketingEmail } }
    : { mode, documentSet, choices: { marketingEmail: choices.marketingEmail } };
}

/** One in-memory key per unchanged payload, including after an unknown outcome. */
export function createMemberConsentKey(createUuid: () => string) {
  let previous: { identity: string; key: string } | undefined;
  return (mode: MemberConsentMode, documentSet: string, choices: MemberConsentChoices): string => {
    const identity = JSON.stringify(memberConsentPayload(mode, documentSet, choices));
    if (previous?.identity === identity) return previous.key;
    const key = createUuid();
    if (!z.uuid().safeParse(key).success) throw new Error("Consent request unavailable.");
    previous = { identity, key };
    return key;
  };
}
