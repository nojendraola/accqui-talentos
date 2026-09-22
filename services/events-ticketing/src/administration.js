// Who may administer the Accqui events programme.
//
// ── THE DIVISION THIS MODULE EXISTS TO KEEP ────────────────────────────────
// `authorization.js` answers WHO is calling — one question, answered at the
// same identity boundary customers use. This answers WHAT they may do, and it
// answers it from the database on EVERY request. Being able to sign in is not
// permission to administer anything.
//
// That division is not new here: migration 010 established it for per-event
// staff, whose roles are checked by a live SELECT on every request so that a
// revocation takes effect immediately rather than at the end of a session.
// Administration works the same way for the same reason.
//
// ── AND THE SEPARATION IT KEEPS FROM SCANNER GRANTS ────────────────────────
// This module reads `ticketing.administration_grants` and NOTHING else. It
// never reads `ticketing.event_staff_grants`, so no per-event door role can
// confer administration. The two role vocabularies are disjoint at the database
// level — neither table's CHECK constraint will accept the other's values — so
// the separation does not depend on this file staying careful.

import { AuthorizationError } from "./authorization.js";

/** The only role. A read-only support role is the obvious second one and is
 *  deliberately not here: this is individual authentication, not a permissions
 *  platform. */
export const EVENTS_ADMIN = "EVENTS_ADMIN";

export class AdministrationGrants {
  constructor(pool) {
    this.pool = pool;
  }

  /**
   * The roles this actor actively holds. A live read, never cached.
   *
   * A cache here would mean a revoked administrator keeps their powers until it
   * expired, which is precisely the moment the revocation was for.
   */
  async rolesFor(memberRef) {
    const { rows } = await this.pool.query(
      `select role from ticketing.administration_grants
        where member_ref = $1 and revoked_at is null`, [memberRef]);
    return rows.map((row) => row.role);
  }

  /**
   * Refuse unless this actor holds an administration grant.
   *
   * The refusal is AUDITED with the real person's reference, not "unauthorised".
   * A signed-in individual who tried to publish an event and was refused is a
   * fact worth being able to look up afterwards — and it is only knowable
   * because identity is established before authority is checked.
   */
  async requireAdministration(actor, { action, resourceRef, requestId } = {}) {
    const held = await this.rolesFor(actor.ref);
    if (!held.includes(EVENTS_ADMIN)) {
      await this.#audit({
        actor, action: action ?? "administration.denied", resourceRef,
        outcome: "DENIED", reason: "no active Events administration grant", requestId,
      }).catch(() => {});
      throw new AuthorizationError(
        "You do not have access to Accqui event administration.");
    }
    return held;
  }

  /**
   * Everyone who currently holds a grant.
   *
   * A READ. There is deliberately no endpoint that writes this table: the
   * serving role has SELECT and nothing else (migration 013), so granting and
   * revoking require database access and go through
   * `scripts/grant-administration.mjs`. An API that could grant itself
   * administration is an API one bug away from granting anybody.
   */
  async list({ includeRevoked = false } = {}) {
    const { rows } = await this.pool.query(`
      select member_ref, role, granted_by, granted_at, revoked_by, revoked_at
        from ticketing.administration_grants
       ${includeRevoked ? "" : "where revoked_at is null"}
       order by granted_at desc
       limit 200`);
    return rows.map((row) => ({
      memberRef: row.member_ref,
      role: row.role,
      grantedBy: row.granted_by,
      grantedAt: row.granted_at.toISOString(),
      revokedBy: row.revoked_by,
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    }));
  }

  async #audit({ actor, action, resourceRef, outcome, reason, requestId }) {
    await this.pool.query(
      `insert into ticketing.audit_events
         (actor_kind, actor_ref, action, resource_kind, resource_ref, outcome, reason, request_id)
       values ($1,$2,$3,'EVENT',$4,$5,$6,$7)`,
      [actor.kind, actor.ref, action, resourceRef ?? null, outcome,
       reason ? reason.slice(0, 1000) : null, requestId ?? null]);
  }
}
