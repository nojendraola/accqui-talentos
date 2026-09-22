// Staff authorization for Events administration.
//
// ── THE DEPENDENCY, NAMED EXACTLY (re-verified 16 September 2026) ───────────
// Production staff authorization is NOT IMPLEMENTED here. Two different things
// are involved, and only the first exists:
//
// 1. The SHARED identity bridge — MERGED to accqui-mobile main (PR #1, #6) and
//    consumed by the website's Rewards gateway (accqui-talentos #36). It verifies
//    a Supabase session (ES256 JWKS, issuer `<project>/auth/v1`, audience
//    `authenticated`, anonymous refused) and maps it to a Rewards member through
//    `accqui.members.external_auth_subject = supabase:<uuid>`
//    (backend/src/runtime/auth.ts: createSupabaseIdentityVerifier(),
//    memberSubjectRef()). It is off unless SUPABASE_AUTH_PROJECT_URL is set, and
//    its own docs record staging only. Supabase tokens carry NO `accqui_role`:
//    the Accqui operator roles in backend/src/operations/claims.ts are reachable
//    only through Firebase claims, and Supabase super-admin is a separate live
//    `profiles.role` check. This service does not call the bridge at all yet.
//
// 2. EVENTS STAFF AUTHORIZATION — ABSENT everywhere. There is no Accqui
//    events-staff role, no per-event door-staff or scanner-operator grant, no
//    scanner device enrollment and no authority epoch. Consuming (1) proves who
//    someone is; deciding that they may administer or scan an event is new work.
//
// Until both exist, `createProductionAuthorizer()` fails closed on every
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

/**
 * The identity authority could not be ASKED.
 *
 * Kept apart from AuthenticationError on purpose. "This session is not valid"
 * and "we could not check this session" are different facts, and collapsing
 * them signs every customer out for somebody else's outage. A 503 says: keep
 * the session you have and try again.
 */
export class IdentityUnavailableError extends Error {
  constructor(message = "We could not check your sign-in just now. Please try again shortly.") {
    super(message);
    this.name = "IdentityUnavailableError";
    this.httpStatus = 503;
    this.code = "identity_unavailable";
  }
}

/**
 * Signed in, but Rewards has no membership for this sign-in yet. Not an outage
 * (503) and not a bad session (401): the customer needs Accqui set up, which
 * the website does through Rewards' own customer route. Events never creates a
 * member itself.
 */
export class MemberSetupRequiredError extends Error {
  constructor(message = "Your Accqui account is still being set up. Please open Accqui Rewards once, then try again.") {
    super(message);
    this.name = "MemberSetupRequiredError";
    this.httpStatus = 409;
    this.code = "account_setup_required";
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
 * The authorizer for when there is no way to establish who the caller is.
 *
 * Returning a principal here would be inventing an authority that does not
 * exist. It is still reached whenever this service is started without a Rewards
 * adapter that can resolve a session, so "we cannot check who you are" stays an
 * outright refusal rather than a shrug.
 */
export function createProductionAuthorizer() {
  return {
    kind: "production",
    async authorize() {
      throw new AuthorizationError(
        "Staff administration is not available: this service is not wired to the Accqui identity bridge "
          + "and no Events staff authority exists yet.",
      );
    },
  };
}

/**
 * The refusals in which Rewards has actually judged the customer's SESSION.
 *
 * Only these may become "please sign in again". Every other refusal (a route
 * that is missing, a contract that drifted, a service credential Rewards will
 * not accept) says nothing about the person, and signing in again cannot fix
 * it. Treating them as a bad session sent the website into a loop on 21
 * September 2026: a shared staging Rewards deployment lost
 * `/v1/service/events/members/resolve`, Express answered with its default
 * HTML 404, that became a generic refusal, the refusal became a 401, and the
 * website bounced between the staff pages and sign-in, where the session was
 * perfectly valid, until the browser gave up.
 *
 * `customer_session_expired` is matched separately by each caller, before
 * this, so it can carry its own message.
 */
const CUSTOMER_SESSION_REFUSALS = new Set(["customer_session_required", "customer_session_invalid"]);

function isCustomerSessionRefusal(error) {
  return error?.name === "RewardsRefusedError" && CUSTOMER_SESSION_REFUSALS.has(error.code);
}

/**
 * The real staff authorizer: the SAME identity boundary customers use.
 *
 * ── WHO, AND ONLY WHO ──────────────────────────────────────────────────────
 * This answers one question — which person is making this request — and it
 * answers it by asking Rewards to resolve the caller's own session, exactly as
 * `createRewardsMemberAuthorizer` below does for a customer. There is ONE
 * authentication boundary in this system and this is it. A second verifier here
 * would be a second thing to keep correct through an identity-provider
 * migration, and the first time the two disagreed, one of them would be wrong
 * about who is publishing an event.
 *
 * WHAT that person may do is a different question, answered in the database by
 * `ticketing.administration_grants` on every request. Being able to sign in is
 * not permission to administer anything, and this function never pretends
 * otherwise: every caller must still check a grant. That is the same division
 * migration 010 established for per-event staff, kept deliberately.
 *
 * ── WHY THE MEMBER REFERENCE ───────────────────────────────────────────────
 * Rewards returns `accqui:<member id>` — the member, never the provider
 * subject — so a grant keyed on it survives a change of identity provider for
 * the same reason an order does. It also means an administrator must already be
 * an Accqui member: resolution is a LOOKUP, and an identity with no membership
 * is refused here rather than quietly read as "not an administrator".
 *
 * ── FAILURES STAY DISTINCT ─────────────────────────────────────────────────
 * An invalid session is 401, an expired one is 401 with its own message, an
 * unusable account is 403, and an identity authority that could not be REACHED
 * is 503 — never a refusal, and never a fall back to a development identity.
 * Telling an administrator "you do not have access" during somebody else's
 * outage sends them to look for the wrong problem.
 */
export function createRewardsStaffAuthorizer(rewards) {
  if (!rewards || typeof rewards.resolveMember !== "function") {
    throw new Error("A Rewards adapter that can resolve a member session is required");
  }
  return {
    kind: "rewards",
    async authorize(headers) {
      const token = bearer(headers.authorization);
      let resolved;
      try {
        resolved = await rewards.resolveMember({ memberToken: token });
      } catch (error) {
        if (error?.name === "RewardsUnavailableError") throw new IdentityUnavailableError();
        if (error?.code === "account_setup_required") {
          throw new AuthorizationError(
            "This sign-in has no Accqui membership, so it cannot hold an Events grant.");
        }
        if (error?.code === "account_unavailable" || error?.code === "member_inactive") {
          throw new AuthorizationError("This account cannot be used at the moment.");
        }
        if (error?.code === "customer_session_expired") {
          throw new AuthenticationError("Your sign-in has expired. Please sign in again.");
        }
        if (isCustomerSessionRefusal(error)) throw new AuthenticationError();
        // An unexpected failure is not permission to proceed.
        throw new IdentityUnavailableError();
      }
      const ref = resolved?.memberRef;
      if (typeof ref !== "string" || !MEMBER_REF.test(ref) || !ref.startsWith("accqui:")) {
        // A verified answer that is not a member reference is not an identity.
        throw new IdentityUnavailableError();
      }
      // `scope: "accqui"` matches the development principal's shape, so the two
      // stay interchangeable everywhere downstream.
      return { kind: "STAFF", ref, scope: "accqui", source: "rewards-verified" };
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
 * Pick a staff authorizer.
 *
 * In production the development one cannot be constructed at all, so the only
 * possibilities there are the Rewards-backed authorizer and the one that
 * refuses. `EVENTS_STAFF_AUTH=rewards` selects the real one locally, so an
 * individual staff sign-in can be exercised on a developer's machine rather
 * than only in a deployment — and it is checked BEFORE the development flag, so
 * a machine configured for real identity cannot silently fall back to a shared
 * token because somebody left a flag set.
 */
export function resolveAuthorizer(env = process.env, { rewards } = {}) {
  const wantsRewards = env.EVENTS_STAFF_AUTH === "rewards";
  const canResolve = Boolean(rewards && typeof rewards.resolveMember === "function");
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_STAFF_AUTH === "true" && !wantsRewards) {
    return createDevelopmentAuthorizer(env);
  }
  if (canResolve) return createRewardsStaffAuthorizer(rewards);
  return createProductionAuthorizer();
}

// ── Member authorization ────────────────────────────────────────────────────
//
// The service cannot authenticate a member in production either. The shared
// identity bridge that verifies a TalentOS (Supabase) session against the
// Rewards member record is merged (accqui-mobile PR #1/#6) and used by the
// website's Rewards gateway, but this service is not wired to it yet.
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
        "Member identity cannot be verified: this service is not wired to the Accqui identity bridge yet.");
    },
  };
}

/**
 * The real member authorizer: Rewards says who the customer is.
 *
 * ── WHY THIS SERVICE DOES NOT VERIFY THE TOKEN ITSELF ──────────────────────
 * Rewards already verifies exactly these sessions, and already owns the member
 * registry the points hang off. A second verifier here would be a second thing
 * to keep correct through an identity-provider migration, and the first time the
 * two disagreed, one of them would be wrong about who owns an order. So this
 * asks, and stores the answer: `accqui:<member id>` — the MEMBER, never the
 * provider subject, so a change of provider does not detach a person from their
 * orders and tickets.
 *
 * Nothing here infers identity from an email address or from a matching UUID.
 * The only input is the customer's own bearer token, and the only answer comes
 * from the identity authority.
 *
 * ── FAILURES STAY DISTINCT ─────────────────────────────────────────────────
 * A refusal about the session is a refusal (401/403). An identity authority that
 * could not be reached is a 503, never a refusal, and NEVER a fall back to a
 * development identity: a header is not authentication, and a bad afternoon is
 * not a reason to start pretending it is.
 */
export function createRewardsMemberAuthorizer(rewards) {
  if (!rewards || typeof rewards.resolveMember !== "function") {
    throw new Error("A Rewards adapter that can resolve a member session is required");
  }
  return {
    kind: "rewards",
    async authorize(headers) {
      const token = bearer(headers.authorization);
      let resolved;
      try {
        resolved = await rewards.resolveMember({ memberToken: token });
      } catch (error) {
        if (error?.name === "RewardsUnavailableError") {
          throw new IdentityUnavailableError();
        }
        if (error?.code === "account_setup_required") throw new MemberSetupRequiredError();
        if (error?.code === "account_unavailable" || error?.code === "member_inactive") {
          throw new AuthorizationError("This account cannot be used to book at the moment.");
        }
        if (error?.code === "customer_session_expired") {
          throw new AuthenticationError("Your sign-in has expired. Please sign in again.");
        }
        if (isCustomerSessionRefusal(error)) throw new AuthenticationError();
        // An unexpected failure is not permission to proceed.
        throw new IdentityUnavailableError();
      }
      const ref = resolved?.memberRef;
      if (typeof ref !== "string" || !MEMBER_REF.test(ref) || !ref.startsWith("accqui:")) {
        // A verified answer that is not a member reference is not an identity.
        // Failing closed here is what stops `ref: undefined` reaching an order.
        throw new IdentityUnavailableError();
      }
      // The token travels with the actor for ONE reason: reserving points needs
      // the customer's own live session at Rewards. Nothing else uses it, and it
      // is never stored, logged or written to an order.
      return { kind: "MEMBER", ref, source: "rewards-verified", token };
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

/**
 * Pick a member authorizer.
 *
 * In production the ONLY possibilities are the Rewards authorizer and the one
 * that refuses: the development authorizer cannot be constructed there at all,
 * and there is deliberately no path from a failed verification to it anywhere.
 * `EVENTS_MEMBER_AUTH=rewards` selects the real one locally, so the identity
 * path can be exercised on a developer's machine rather than only in a
 * deployment.
 */
export function resolveMemberAuthorizer(env = process.env, { rewards } = {}) {
  const wantsRewards = env.EVENTS_MEMBER_AUTH === "rewards";
  const canResolve = Boolean(rewards && typeof rewards.resolveMember === "function");
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_MEMBER_AUTH === "true" && !wantsRewards) {
    return createDevelopmentMemberAuthorizer(env);
  }
  if (canResolve) return createRewardsMemberAuthorizer(rewards);
  return createProductionMemberAuthorizer();
}

// ── Event staff (per-event managers and scanner operators) ──────────────────
//
// WHO someone is and WHAT they may do at an event are separate questions.
// The second is answered in the database, by `ticketing.event_staff_grants`,
// on every request (scanning.js). This seam answers only the first.
//
// The blanket production refusal is GONE. It said "this service is not wired to
// the Accqui identity bridge", and that stopped being true: administration
// already resolves a signed-in person through Rewards, and door staff now use
// the SAME interface — `rewards.resolveMember({ memberToken })`, one call, one
// answer, the same one customers and administrators get.
//
// Nothing else about door authority changed. The grant is still per-event, still
// `ticketing.event_staff_grants`, still checked live on every request. There is
// no new identity system, no new role table, and no second verifier: proving who
// somebody is and deciding they may work a door remain two separate steps, and
// this seam only ever does the first.

const STAFF_REF = /^[A-Za-z0-9:_@.-]{3,200}$/;

/**
 * The authorizer for when there is no way to establish who is at the door.
 *
 * Reached whenever the service is started without a Rewards adapter that can
 * resolve a session. "We cannot check who you are" stays an outright refusal
 * rather than a shrug — but it is no longer the ONLY production answer, because
 * the dependency it named now exists.
 */
export function createProductionEventStaffAuthorizer() {
  return {
    kind: "production",
    async authorize() {
      throw new AuthorizationError(
        "Event staff identity cannot be verified: this service was started without a way to "
        + "resolve a signed-in session.");
    },
  };
}

/**
 * The real door authorizer: THE SAME member-resolution interface as everybody
 * else.
 *
 * One identity boundary, used three times over: a customer reserving points, an
 * administrator publishing an event, and now a door manager preparing a pack.
 * Each is `rewards.resolveMember({ memberToken })`, returning `accqui:<member
 * id>` — the member, never the provider subject, so a grant survives an
 * identity-provider change for the same reason an order does.
 *
 * ── WHAT THIS DELIBERATELY DOES NOT DO ─────────────────────────────────────
 * It does not decide anything. `ScanningRepository.requireRole` still reads
 * `ticketing.event_staff_grants` for THIS event on every request, and a person
 * with a perfectly good session and no grant is refused exactly as before. No
 * role table was added, no permission was widened, and holding an
 * administration grant still confers nothing here.
 *
 * ── AND WHAT IT IS NOT ─────────────────────────────────────────────────────
 * A DEVICE is not a person and never comes through here. A scanner phone
 * authenticates with its own credential on its own scheme
 * (`Authorization: Scanner <id>.<secret>`, verified against a stored hash in
 * scanning.js), because its authority is its enrolment and its authority epoch,
 * not somebody's session. That separation is what lets a phone keep working
 * offline, and it is untouched.
 */
export function createRewardsEventStaffAuthorizer(rewards) {
  if (!rewards || typeof rewards.resolveMember !== "function") {
    throw new Error("A Rewards adapter that can resolve a member session is required");
  }
  return {
    kind: "rewards",
    async authorize(headers) {
      const token = bearer(headers.authorization);
      let resolved;
      try {
        resolved = await rewards.resolveMember({ memberToken: token });
      } catch (error) {
        if (error?.name === "RewardsUnavailableError") throw new IdentityUnavailableError();
        if (error?.code === "account_setup_required") {
          throw new AuthorizationError(
            "This sign-in has no Accqui membership, so it cannot hold an event role.");
        }
        if (error?.code === "account_unavailable" || error?.code === "member_inactive") {
          throw new AuthorizationError("This account cannot be used at the moment.");
        }
        if (error?.code === "customer_session_expired") {
          throw new AuthenticationError("Your sign-in has expired. Please sign in again.");
        }
        if (isCustomerSessionRefusal(error)) throw new AuthenticationError();
        // An unexpected failure is not permission to proceed.
        throw new IdentityUnavailableError();
      }
      const ref = resolved?.memberRef;
      if (typeof ref !== "string" || !MEMBER_REF.test(ref) || !ref.startsWith("accqui:")) {
        throw new IdentityUnavailableError();
      }
      // `kind: "EVENT_STAFF"` is what the audit trail records, so a door action
      // is never confused with an administration one even though the reference
      // is the same person.
      return { kind: "EVENT_STAFF", ref, source: "rewards-verified" };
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

/**
 * Pick a door authorizer.
 *
 * `EVENTS_EVENT_STAFF_AUTH=rewards` selects real identity, and it is checked
 * BEFORE the development flag so a machine configured for real sign-in cannot
 * silently fall back to a header because somebody left a flag set. In production
 * the development one cannot be constructed at all, so the only possibilities
 * there are the real authorizer and the one that refuses.
 */
export function resolveEventStaffAuthorizer(env = process.env, { rewards } = {}) {
  const wantsRewards = env.EVENTS_EVENT_STAFF_AUTH === "rewards";
  const canResolve = Boolean(rewards && typeof rewards.resolveMember === "function");
  if (env.NODE_ENV !== "production" && env.EVENTS_DEV_EVENT_STAFF_AUTH === "true" && !wantsRewards) {
    return createDevelopmentEventStaffAuthorizer(env);
  }
  if (canResolve) return createRewardsEventStaffAuthorizer(rewards);
  return createProductionEventStaffAuthorizer();
}
