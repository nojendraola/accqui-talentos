import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const GUEST_REF = /^guest:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE = /^\+?[0-9][0-9 ()-]{7,24}$/;
const EXCHANGE_CODE = /^[A-Za-z0-9_-]{43}$/;
const DEFAULT_GUEST_TICKET_LIMIT = 6;

export class GuestAccessError extends Error {
  constructor(message, code = "guest_access_refused", httpStatus = 401) {
    super(message);
    this.name = "GuestAccessError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function guestCheckoutEnabled(env = process.env) {
  return env.EVENTS_GUEST_CHECKOUT_ENABLED === "true";
}

export function guestTicketLimit(env = process.env) {
  const raw = env.EVENTS_GUEST_MAX_TICKETS_PER_ORDER?.trim();
  if (!raw) return DEFAULT_GUEST_TICKET_LIMIT;
  if (!/^\d{1,2}$/.test(raw)) {
    throw new GuestAccessError("Guest ticket limit is invalid", "guest_checkout_unavailable", 503);
  }
  const limit = Number(raw);
  if (limit < 1 || limit > 20) {
    throw new GuestAccessError("Guest ticket limit is invalid", "guest_checkout_unavailable", 503);
  }
  return limit;
}

function configured(env, key, minimum = 32) {
  const value = env[key]?.trim();
  if (!value || value.length < minimum) {
    throw new GuestAccessError("Guest checkout is not configured", "guest_checkout_unavailable", 503);
  }
  return value;
}

function equal(a, b) {
  const left = Buffer.from(String(a ?? ""));
  const right = Buffer.from(String(b ?? ""));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function requireGuestWebsite(headers, env = process.env) {
  if (!guestCheckoutEnabled(env)) {
    throw new GuestAccessError("Guest checkout is not available", "guest_checkout_unavailable", 404);
  }
  const expected = configured(env, "EVENTS_GUEST_WEBSITE_TOKEN");
  if (!equal(headers["x-accqui-guest-website"], expected)) {
    throw new GuestAccessError("Guest checkout request was not authorised");
  }
}

export function validateGuestCheckout(input) {
  const guestRef = typeof input?.guestRef === "string" ? input.guestRef.trim() : "";
  const fullName = typeof input?.fullName === "string" ? input.fullName.trim().replace(/\s+/g, " ") : "";
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  const mobile = typeof input?.mobile === "string" ? input.mobile.trim().replace(/\s+/g, " ") : "";
  if (!GUEST_REF.test(guestRef)) throw new GuestAccessError("Guest reference is invalid", "invalid_request", 422);
  if (fullName.length < 2 || fullName.length > 120) throw new GuestAccessError("Enter your full name", "invalid_request", 422);
  if (email.length > 320 || !EMAIL.test(email)) throw new GuestAccessError("Enter a valid email address", "invalid_request", 422);
  if (mobile.length > 25 || !MOBILE.test(mobile)) throw new GuestAccessError("Enter a valid mobile number", "invalid_request", 422);
  if (input?.termsAccepted !== true) throw new GuestAccessError("Accept the event terms to continue", "invalid_request", 422);
  return { guestRef, fullName, email, mobile, termsAccepted: true };
}

export function assertGuestQuantity(quantity, env = process.env) {
  const limit = guestTicketLimit(env);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > limit) {
    throw new GuestAccessError(`Guest checkout allows up to ${limit} tickets per booking`, "guest_ticket_limit", 422);
  }
  return quantity;
}

function secret(env) {
  return configured(env, "EVENTS_GUEST_ACCESS_SECRET", 48);
}

function sign(encoded, env) {
  return createHmac("sha256", secret(env)).update(encoded).digest("base64url");
}

export function issueGuestAccessToken({ orderId, guestRef }, env = process.env, now = new Date()) {
  if (!ORDER_ID.test(orderId) || !GUEST_REF.test(guestRef)) {
    throw new GuestAccessError("Guest ticket access could not be created", "guest_access_unavailable", 500);
  }
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    orderId,
    guestRef,
    exp: Math.floor(now.getTime() / 1000) + 60 * 60 * 24 * 45,
  })).toString("base64url");
  return `${payload}.${sign(payload, env)}`;
}

export function verifyGuestAccessToken(value, orderId, env = process.env, now = new Date()) {
  if (!guestCheckoutEnabled(env)) throw new GuestAccessError("Guest checkout is not available", "not_found", 404);
  const raw = typeof value === "string" && value.startsWith("Guest ") ? value.slice(6).trim() : "";
  const [payload, signature, extra] = raw.split(".");
  if (!payload || !signature || extra || !equal(signature, sign(payload, env))) {
    throw new GuestAccessError("This private ticket link is invalid or has expired");
  }
  let parsed;
  try { parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { parsed = null; }
  if (parsed?.v !== 1 || parsed.orderId !== orderId || !ORDER_ID.test(parsed.orderId)
      || !GUEST_REF.test(parsed.guestRef) || !Number.isSafeInteger(parsed.exp)
      || parsed.exp < Math.floor(now.getTime() / 1000)) {
    throw new GuestAccessError("This private ticket link is invalid or has expired");
  }
  return { ref: parsed.guestRef, source: "guest-access" };
}

function exchangeDigest(code) {
  return createHash("sha256").update(code).digest("hex");
}

/** Create a short-lived, one-use delivery code. The raw code is emailed in a
 * URL fragment, which browsers do not send in HTTP requests or referrers. */
export async function createGuestAccessExchange(pool, { orderId, guestRef }, env = process.env, now = new Date()) {
  if (!guestCheckoutEnabled(env) || !ORDER_ID.test(orderId) || !GUEST_REF.test(guestRef)) {
    throw new GuestAccessError("Guest ticket access could not be created", "guest_access_unavailable", 503);
  }
  const code = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);
  await pool.query(`
    insert into ticketing.guest_ticket_exchanges (order_id, guest_ref, token_hash, expires_at)
    values ($1,$2,$3,$4)
    on conflict (order_id) do update
      set guest_ref = excluded.guest_ref,
          token_hash = excluded.token_hash,
          expires_at = excluded.expires_at,
          consumed_at = null
  `, [orderId, guestRef, exchangeDigest(code), expiresAt.toISOString()]);
  return code;
}

/** Atomically consume the email code. A replay updates no row and receives the
 * same generic refusal as a wrong, expired or unknown code. */
export async function consumeGuestAccessExchange(pool, { orderId, code }, env = process.env, now = new Date()) {
  if (!guestCheckoutEnabled(env) || !ORDER_ID.test(orderId) || !EXCHANGE_CODE.test(code ?? "")) {
    throw new GuestAccessError("This private ticket link is invalid or has expired");
  }
  const { rows } = await pool.query(`
    update ticketing.guest_ticket_exchanges
       set consumed_at = $3
     where order_id = $1
       and token_hash = $2
       and consumed_at is null
       and expires_at > $3
    returning guest_ref
  `, [orderId, exchangeDigest(code), now.toISOString()]);
  const guestRef = rows[0]?.guest_ref;
  if (!GUEST_REF.test(guestRef ?? "")) {
    throw new GuestAccessError("This private ticket link is invalid or has expired");
  }
  return { ref: guestRef, source: "guest-exchange" };
}
