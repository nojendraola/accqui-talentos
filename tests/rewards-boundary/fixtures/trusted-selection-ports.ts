/** DESIGN ONLY, NOT FROZEN. No implementations, bearer format, route/header,
 * database schema, auth mutation or live registration are supplied here. */
export type CreditOperationalRole = 'staff' | 'manager' | 'support';

/** Constructed by genuine exact-project/tenant, revocation-checked server auth.
 * No credential bytes in this projection. A UID alone is not a session version. */
export interface VerifiedCreditSession {
  readonly subjectId: string;
  readonly sessionRef: string;
  readonly sessionGeneration: string;
  readonly projectId: string;
  readonly tenantId: string;
}

/** Internal opaque reference from a reviewed server selection carrier. A browser
 * selection is only an untrusted candidate until authoritative resolution. */
export interface CreditSelectionReference { readonly selectionId: string; readonly expectedRevision: string }

/** All revision/generation strings are opaque equality tokens, not sortable
 * counters. Relevant transitions must not reuse an outstanding old token,
 * including branch A -> B -> A or regrant of the same role/assignment. */

export type TrustedCreditSelection = Readonly<{
  readonly projectId: string;
  readonly tenantId: string;
  readonly subjectId: string;
  readonly sessionRef: string;
  readonly sessionGeneration: string;
  readonly selectionId: string;
  readonly selectionRevision: string;
  readonly branchId: string;
  readonly assignmentId: string;
  readonly assignmentRevision: string;
  /** Opaque comparison key for the complete immutable selection tuple. Not a
   * credential or identity substitute; changes on every invalidating transition. */
  readonly scopeKey: string;
}> & (
  | { readonly creditRole: 'staff' | 'manager'; readonly authorityKind: 'partner_branch_assignment' }
  | { readonly creditRole: 'support'; readonly authorityKind: 'accqui_support_grant' }
);

export interface CreditSelectionLease {
  readonly snapshot: TrustedCreditSelection;
  /** Local invalidation aborts waiting work. An abort cannot undo a committed
   * payment confirmation; the old request remains uncertain until status read. */
  readonly signal: AbortSignal;
  /** Local latch only; never a substitute for async authoritative revalidation.
   * False after invalidation/disposal or loss of a required invalidation source. */
  isCurrent(): boolean;
  dispose(): void;
}

export interface TrustedCreditSelectionPort {
  /** No first-business fallback, missing/ambiguous selection, legacy location
   * equality, custom-claim authority, or automatic owner/superadmin role upgrade. */
  acquire(session: VerifiedCreditSession, reference: CreditSelectionReference): Promise<CreditSelectionLease>;
  /** Check exact project/tenant/subject and current session, selection, assignment
   * and role revisions; repeat this boundary in transaction authorization too.
   * Reject a changed tuple; never refresh/rebind the existing lease in place.
   * Called at the innermost dispatch gate AFTER awaited IAM/ADC or other request
   * preparation, and again before publishing a fully decoded response. A check
   * before an async transport wrapper does not cover revocation during IAM. */
  assertCurrent(session: VerifiedCreditSession, lease: CreditSelectionLease): Promise<void>;
}

/** Backend projection is valid only after independently authenticating the
 * incoming credential and resolving its reviewed carrier. Transaction auth must
 * recheck scope/assignment/member bindings for mutations, reads and retries.
 * Transport/callback propagation is an integration dependency, not a new header. */
export interface CreditSelectionTransactionAuthorization<TTransaction> {
  assertCurrent(tx: TTransaction, snapshot: TrustedCreditSelection): Promise<void>;
}
