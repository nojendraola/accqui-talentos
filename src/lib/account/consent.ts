// What "current" means for each consent, and what a valid consent decision is.
//
// ── WHY THIS IS PURE, AND SEPARATE FROM THE TABLE ──────────────────────────
// `supabase/migrations/0038_user_consents.sql` stores WHICH version a person
// agreed to. It does not — and must not — decide what the current version IS.
// That decision changes what an agreement means, so it is pinned in code and
// changed only by a code change and a review, exactly as the AI model id is
// (AGENTS.md, 0036/0037). Keeping it here, with no database import, is what
// lets the rule be read and tested without a schema.
//
// This module has no `supabaseAdmin`, no `Database` type, no `server-only`. It
// is the vocabulary and the rules; the route and the write path (which need the
// generated types, and therefore the migration applied first) import from here.
import "server-only";

/** The documents and permissions a person decides about. Mirrors the DB enum. */
export const CONSENT_TYPES = [
  "TERMS_OF_USE",
  "PRIVACY_NOTICE",
  "PRODUCT_UPDATES",
] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];

export type ConsentDecision = "GRANTED" | "WITHDRAWN";
export type ConsentSource = "ACCOUNT_CREATION" | "ACCOUNT_SETTINGS";

/**
 * The versions currently in force.
 *
 * ── WHY A DATE, AND WHY IT IS THE WHOLE IDENTITY ───────────────────────────
 * A version string only has to do one thing: differ whenever the words a person
 * is agreeing to differ, so that "they agreed to the 14 August Terms" and "they
 * have not seen the 1 September Terms" are distinguishable facts. An ISO date is
 * the smallest thing that does that and reads unambiguously to a human auditor.
 * It is NOT a semver — there is no meaningful "minor" change to a legal
 * document; any change that matters is a new version everyone must re-agree to.
 *
 * ── RAISING A VERSION IS A DELIBERATE ACT ──────────────────────────────────
 * Changing a value here means every existing consent is now to a SUPERSEDED
 * version. Whether that requires re-consent, and how the app prompts for it, is
 * a product-and-legal decision — the constant makes the change visible in a
 * diff rather than letting it happen silently through a CMS.
 *
 * PRODUCT_UPDATES has no entry: marketing permission is not assent to a
 * versioned document, and the migration's CHECK refuses a version on it.
 */
export const CONSENT_DOCUMENT_VERSIONS = {
  TERMS_OF_USE: "2026-08-16",
  PRIVACY_NOTICE: "2026-08-16",
} as const satisfies Partial<Record<ConsentType, string>>;

/** The consents a person MUST grant to hold an account. */
export const REQUIRED_CONSENTS = ["TERMS_OF_USE", "PRIVACY_NOTICE"] as const;

/** The consents a person MAY grant, and may later withdraw. */
export const OPTIONAL_CONSENTS = ["PRODUCT_UPDATES"] as const;

/**
 * Does this type carry a versioned document?
 *
 * The single source of the rule the migration's `user_consents_version_coherent`
 * CHECK enforces — kept here too so the route can refuse a bad shape with a 400
 * before the database refuses it with a 23514, which would surface as a 500.
 */
export function isVersionedConsent(
  type: ConsentType,
): type is keyof typeof CONSENT_DOCUMENT_VERSIONS {
  return type in CONSENT_DOCUMENT_VERSIONS;
}

/**
 * The version to record for a decision about `type`, or `null` for the
 * unversioned one. The client never supplies this — it agrees to whatever is
 * current, and "current" is decided here, not sent up. A client-supplied
 * version would let someone record assent to a version they were never shown.
 */
export function currentVersionFor(type: ConsentType): string | null {
  return isVersionedConsent(type) ? CONSENT_DOCUMENT_VERSIONS[type] : null;
}

/**
 * The one decision the app records at account creation: both required consents,
 * granted, plus the person's answer on product updates. Returned as the rows a
 * write path will insert, with server-owned fields (`decided_at`, `source`)
 * added at the boundary — this function decides the SHAPE, never the clock.
 */
export interface ConsentDecisionInput {
  readonly type: ConsentType;
  readonly decision: ConsentDecision;
  readonly documentVersion: string | null;
}

export function accountCreationConsents(
  wantsProductUpdates: boolean,
): ConsentDecisionInput[] {
  const required: ConsentDecisionInput[] = REQUIRED_CONSENTS.map((type) => ({
    type,
    decision: "GRANTED",
    documentVersion: currentVersionFor(type),
  }));

  // Product updates is recorded EITHER WAY. Recording only an opt-in would make
  // "declined" indistinguishable from "never asked", and the second is the
  // state that lets the app nag someone who already said no.
  const marketing: ConsentDecisionInput = {
    type: "PRODUCT_UPDATES",
    decision: wantsProductUpdates ? "GRANTED" : "WITHDRAWN",
    documentVersion: null,
  };

  return [...required, marketing];
}

/** A decision a caller asks to record; the version is server-owned, not sent. */
export interface ConsentChoice {
  readonly type: ConsentType;
  readonly decision: ConsentDecision;
}

/** A recorded consent, reduced to the fields idempotency compares. */
export interface ConsentState {
  readonly type: ConsentType;
  readonly decision: ConsentDecision;
  readonly documentVersion: string | null;
}

/**
 * Which decisions actually need a new row, given the caller's current state.
 *
 * ── STATE-BASED IDEMPOTENCY, AS A PURE FUNCTION ────────────────────────────
 * A decision whose `(decision, current document version)` already matches the
 * latest state for its type is skipped. That is what makes a lost-response retry
 * of the same batch create NO duplicate consent events — the thing the
 * `Idempotency-Key` promises, achieved without a key column (0038 has none, and
 * adding one is a migration). The version is server-owned (`currentVersionFor`),
 * so a re-consent to a NEW document version IS a new row, not a skipped one.
 * Kept pure so this exact rule is unit-tested without a database.
 */
export function consentsToRecord(
  current: readonly ConsentState[],
  decisions: readonly ConsentChoice[],
): ConsentState[] {
  const latest = new Map(current.map((entry) => [entry.type, entry]));
  return decisions.flatMap((choice) => {
    const documentVersion = currentVersionFor(choice.type);
    const existing = latest.get(choice.type);
    if (
      existing &&
      existing.decision === choice.decision &&
      existing.documentVersion === documentVersion
    ) {
      return [];
    }
    return [{ type: choice.type, decision: choice.decision, documentVersion }];
  });
}

/**
 * Whether a decision a caller is asking to record is one the app is allowed to
 * make through the settings surface.
 *
 * V1 rule: a REQUIRED consent can only ever be GRANTED. Withdrawing the Terms or
 * the Privacy Notice is not a toggle — it is leaving the service, which is
 * account deletion, and must not be reachable as an ordinary consent write. Only
 * PRODUCT_UPDATES may be toggled either way after creation.
 */
export function isPermittedSettingsChange(
  type: ConsentType,
  decision: ConsentDecision,
): boolean {
  if (type === "PRODUCT_UPDATES") return true;
  return decision === "GRANTED";
}
