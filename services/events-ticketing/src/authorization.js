// Staff authorization for Events administration.
//
// ── THE DEPENDENCY, NAMED EXACTLY ───────────────────────────────────────────
// Production staff authorization is NOT IMPLEMENTED here, and cannot be yet. It
// depends on work that is written but unmerged:
//
//   repo:   nojendraola/accqui-mobile
//   branch: ola/supabase-rewards-identity   commit b9db817   (open draft PR #1)
//   files:  backend/src/runtime/auth.ts     — createMemberIdentityVerifier(),
//                                             createSupabaseIdentityVerifier(),
//                                             memberSubjectRef()
//           backend/src/operations/claims.ts — parseOpsPrincipal(), the
//                                             `accqui_role` claim policy
//           backend/src/operations/repository.ts — activatePrincipal(), which
//                                             re-checks the claim against the
//                                             authoritative membership tables
//                                             on EVERY request
//
// That stack already does the hard part correctly: issuer-routed verifier
// selection, strict per-provider signature/issuer/audience checks, `accqui_role`
// treated as an untrusted claim that a policy accepts or rejects, and a live
// membership re-check so a revoked operator loses access immediately rather
// than when a token happens to expire.
//
// Events must CONSUME that, not build a second staff authority. Until it is
// merged and reachable, `createProductionAuthorizer()` fails closed on every
// request. It does not "allow for now"; it refuses.
//
// ── WHY PARTNER ACCESS IS NOT STAFF ACCESS ──────────────────────────────────
// A merchant with partner access can administer their own offers. That is not
// permission to create an Accqui event, set an allocation Accqui paid for, or
// change a price floor. Events administration is an `accqui`-scope operation,
// never a `partner`-scope one, and this module never reads a partner claim.

export class AuthorizationError extends Error {
  constructor(message = "You do not have access to this area.") {
    super(message);
    this.name = "AuthorizationError";
    this.httpStatus = 403;
    this.code = "operations_forbidden";
  }
}

export class AuthenticationError extends Error {
  constructor(message = "Please sign in again.") {
    super(message);
    this.name = "AuthenticationError";
    this.httpStatus = 401;
    this.code = "authentication_required";
  }
}

function bearer(header) {
  if (typeof header !== "string" || !header.startsWith("Bearer ")) throw new AuthenticationError();
  const token = header.slice("Bearer ".length).trim();
  if (!token) throw new AuthenticationError();
  return token;
}

/**
 * The production authorizer. Deliberately unimplemented and deliberately loud.
 *
 * Returning a principal here would be inventing an authority that does not
 * exist. Throwing keeps the honest state of the world: staff administration
 * cannot be enabled in a hosted environment until the identity bridge above is
 * merged, deployed, and wired in.
 */
export function createProductionAuthorizer() {
  return {
    kind: "production",
    async authorize() {
      throw new AuthorizationError(
        "Staff administration is not available: the Accqui identity bridge " +
          "(accqui-mobile PR #1, ola/supabase-rewards-identity) is not merged or deployed.",
      );
    },
  };
}

/**
 * The development authorizer.
 *
 * THREE conditions, all required, none of them a default:
 *   1. NODE_ENV must not be "production";
 *   2. EVENTS_DEV_STAFF_AUTH must be the exact string "true";
 *   3. EVENTS_DEV_STAFF_TOKEN must be set, at least 24 characters, and is
 *      compared in full.
 *
 * It grants access to a LOCAL DATABASE ONLY, because it is the only authorizer
 * a developer can construct and it cannot be constructed in production at all.
 * It issues nothing, signs nothing and reaches no identity provider, so there is
 * no credential here that could be replayed anywhere else.
 */
export function createDevelopmentAuthorizer(env = process.env) {
  if (env.NODE_ENV === "production") {
    throw new Error("The development staff authorizer must never be constructed in production");
  }
  if (env.EVENTS_DEV_STAFF_AUTH !== "true") {
    throw new Error('EVENTS_DEV_STAFF_AUTH must be exactly "true" to use the development authorizer');
  }
  const expected = env.EVENTS_DEV_STAFF_TOKEN;
  if (typeof expected !== "string" || expected.length < 24) {
    throw new Error("EVENTS_DEV_STAFF_TOKEN must be set and at least 24 characters");
  }
  const actor = env.EVENTS_DEV_STAFF_ACTOR || "dev:local-operator";

  return {
    kind: "development",
    async authorize(headers) {
      const token = bearer(headers.authorization);
      if (token.length !== expected.length) throw new AuthorizationError();
      // Length-equal comparison without early exit. Not a meaningful defence for
      // a local-only token, but the shape is what the production path needs and
      // copying a sloppy comparison forward is how it ends up shipped.
      let diff = 0;
      for (let i = 0; i < token.length; i += 1) diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
      if (diff !== 0) throw new AuthorizationError();
      return { kind: "STAFF", ref: actor, scope: "accqui", source: "development" };
    },
  };
}

/**
 * Pick an authorizer from the environment.
 *
 * In production this is always the production authorizer, whatever the other
 * variables say — the development one cannot even be constructed there.
 */
export function resolveAuthorizer(env = process.env) {
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_STAFF_AUTH === "true") {
    return createDevelopmentAuthorizer(env);
  }
  return createProductionAuthorizer();
}

// ── Member authorization ────────────────────────────────────────────────────
//
// The service cannot authenticate a member either, and for the same reason it
// cannot authenticate staff: the bridge that would let it verify a TalentOS
// (Supabase) identity against the Rewards member record exists only on an
// unmerged draft branch (nojendraola/accqui-mobile PR #1,
// `ola/supabase-rewards-identity` @ b9db817).
//
// So the production member authorizer refuses and names the dependency, and the
// development one takes an opaque member reference from a header behind two
// independent flags. A header a caller chooses is NOT authentication, and the
// development authorizer says so in its `source` field so that every order it
// creates is marked as having been made on an unverified identity.

const MEMBER_REF = /^[A-Za-z0-9:_-]{8,200}$/;

export function createProductionMemberAuthorizer() {
  return {
    kind: "production",
    async authorize() {
      throw new AuthorizationError(
        "Member identity cannot be verified: the Accqui identity bridge "
        + "(nojendraola/accqui-mobile PR #1, ola/supabase-rewards-identity) is not merged or deployed.");
    },
  };
}

export function createDevelopmentMemberAuthorizer(env = process.env) {
  if (env.NODE_ENV === "production") {
    throw new Error("The development member authorizer must never be constructed in production");
  }
  if (env.EVENTS_DEV_MEMBER_AUTH !== "true") {
    throw new Error('EVENTS_DEV_MEMBER_AUTH must be exactly "true" to use the development member authorizer');
  }
  return {
    kind: "development",
    async authorize(headers) {
      const ref = headers["x-accqui-member-ref"];
      if (typeof ref !== "string" || !MEMBER_REF.test(ref)) {
        throw new AuthenticationError(
          "A development member reference is required in x-accqui-member-ref");
      }
      // `source: "development-unverified"` travels with the actor so no caller
      // can mistake this for a verified identity.
      return { kind: "MEMBER", ref, source: "development-unverified" };
    },
  };
}

export function resolveMemberAuthorizer(env = process.env) {
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_MEMBER_AUTH === "true") {
    return createDevelopmentMemberAuthorizer(env);
  }
  return createProductionMemberAuthorizer();
}

// ── Event staff (per-event managers and scanner operators) ──────────────────
//
// WHO someone is and WHAT they may do at an event are separate questions.
// The second is answered in the database, by `ticketing.event_staff_grants`,
// on every request (scanning.js). This seam answers only the first.
//
// There is NO production event-staff identity: the shared Supabase↔Rewards
// bridge proves a member, not an Accqui events operator, and this service is
// not wired to it. So production refuses. Development takes a staff reference
// from a header behind an explicit flag and labels it unverified — exactly as
// the development member authorizer does. A grant is still required.

const STAFF_REF = /^[A-Za-z0-9:_@.-]{3,200}$/;

export function createProductionEventStaffAuthorizer() {
  return {
    kind: "production",
    async authorize() {
      throw new AuthorizationError(
        "Event staff identity cannot be verified: no Events staff authority exists and this service "
        + "is not wired to the Accqui identity bridge.");
    },
  };
}

export function createDevelopmentEventStaffAuthorizer(env = process.env) {
  if (env.NODE_ENV === "production") {
    throw new Error("The development event staff authorizer must never be constructed in production");
  }
  if (env.EVENTS_DEV_EVENT_STAFF_AUTH !== "true") {
    throw new Error('EVENTS_DEV_EVENT_STAFF_AUTH must be exactly "true" to use the development event staff authorizer');
  }
  return {
    kind: "development",
    async authorize(headers) {
      const ref = headers["x-accqui-dev-staff-ref"];
      if (typeof ref !== "string" || !STAFF_REF.test(ref)) {
        throw new AuthenticationError("A development staff reference is required in x-accqui-dev-staff-ref");
      }
      return { kind: "EVENT_STAFF", ref, source: "development-unverified" };
    },
  };
}

export function resolveEventStaffAuthorizer(env = process.env) {
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_EVENT_STAFF_AUTH === "true") {
    return createDevelopmentEventStaffAuthorizer(env);
  }
  return createProductionEventStaffAuthorizer();
}
