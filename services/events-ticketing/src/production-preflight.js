// Production preflight: can THIS configuration sell a real ticket?
//
// Run inside the real container with the real environment (for example as a
// one-off Cloud Run job execution of the same image), before sales open:
//
//   node src/preflight.js            -> JSON report, exit 0 only if sale-ready
//
// It reuses the service's own startup resolvers, so it checks exactly what the
// API and worker will do. It reports setting NAMES and outcomes only; a value
// (a key, a token, a URL's credentials) is never printed.
//
// Two levels, because the release goes dark first:
//   `runnable`   - nothing here would stop a production deployment starting or
//                  would silently serve development behaviour;
//   `saleReady`  - additionally, everything a real sale needs is present:
//                  live payments, PRODUCTION tickets, email, scanner timing.
// The owner's decisions (timing values, minimum amount) are checked for
// PRESENCE, never judged: the numbers are theirs.

import { resolveRewardsAdapter } from "./rewards-adapter.js";
import { resolveScanningTiming } from "./scanning.js";
import { resolvePaymentProvider, resolveWebhookSecret } from "./stripe.js";
import { resolveTicketSigner } from "./ticket-credentials.js";
import { resolveTicketMailer } from "./ticket-mail.js";
import { paymentMinimumPence } from "./order-pricing.js";
import { guestTicketLimit } from "./guest-access.js";

const https = (value) => {
  try { return new URL(value).protocol === "https:"; } catch { return false; }
};

export function productionPreflight(env = process.env) {
  const checks = [];
  // level: "run" = required to run safely at all; "sale" = required to sell.
  const check = (name, level, fn) => {
    try {
      const detail = fn();
      checks.push({ name, level, ok: detail === true || detail?.ok === true,
        ...(typeof detail === "object" && detail?.detail ? { detail: detail.detail } : {}),
        ...(typeof detail === "string" ? { detail } : {}) });
    } catch (error) {
      // Resolver errors name settings, never values (they are written that way).
      checks.push({ name, level, ok: false, detail: error.message });
    }
  };
  const fail = (detail) => ({ ok: false, detail });

  check("NODE_ENV is production", "run", () => env.NODE_ENV === "production" || fail("NODE_ENV must be production"));
  check("no development seams are configured", "run", () => {
    const dev = Object.keys(env).filter((k) => k.startsWith("EVENTS_DEV_"));
    const other = ["STRIPE_API_BASE", "EVENTS_REWARDS_SERVICE_TOKEN", "EVENTS_REWARDS_MEMBER_TOKEN"]
      .filter((k) => env[k]?.trim());
    return dev.length + other.length === 0 || fail(`remove: ${[...dev, ...other].join(", ")}`);
  });
  check("database is configured", "run", () => Boolean(env.DATABASE_URL?.trim()) || fail("DATABASE_URL is missing"));
  check("guest checkout is either off or fully configured", "run", () => {
    const enabled = env.EVENTS_GUEST_CHECKOUT_ENABLED === "true";
    const runtime = env.EVENTS_RUNTIME_KIND?.trim() || "api";
    if (!new Set(["api", "worker"]).has(runtime)) return fail("EVENTS_RUNTIME_KIND must be api or worker");
    guestTicketLimit(env);
    if (!enabled) return true;
    if (runtime === "worker") return true;
    if ((env.EVENTS_GUEST_WEBSITE_TOKEN?.trim().length ?? 0) < 32) {
      return fail("EVENTS_GUEST_WEBSITE_TOKEN is missing or shorter than 32 characters");
    }
    if ((env.EVENTS_GUEST_ACCESS_SECRET?.trim().length ?? 0) < 48) {
      return fail("EVENTS_GUEST_ACCESS_SECRET is missing or shorter than 48 characters");
    }
    return true;
  });

  check("Rewards is the production identity and points authority", "run", () => {
    const adapter = resolveRewardsAdapter(env);
    if (adapter.kind !== "rewards-service") return fail("EVENTS_REWARDS_API_BASE_URL is not set");
    if (!https(env.EVENTS_REWARDS_API_BASE_URL)) return fail("EVENTS_REWARDS_API_BASE_URL must be https");
    return true;
  });

  check("tickets are signed in the PRODUCTION trust domain", "sale", () => {
    const signer = resolveTicketSigner(env);
    if (!signer) return fail("EVENTS_TICKET_ISSUANCE / EVENTS_TICKET_SIGNING_KEY are not set");
    return signer.trustDomain === "PRODUCTION" || fail("EVENTS_TICKET_TRUST_DOMAIN is not PRODUCTION");
  });

  check("payments use a live Stripe key", "sale", () => {
    const provider = resolvePaymentProvider(env);
    if (!provider) return fail("STRIPE_SECRET_KEY is not set");
    const live = /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY.trim());
    return live || fail("STRIPE_SECRET_KEY is a test key");
  });
  check("Stripe webhooks are verified", "sale", () => {
    const secret = resolveWebhookSecret(env);
    if (!secret) return fail("STRIPE_WEBHOOK_SECRET is not set");
    return secret.startsWith("whsec_") || fail("STRIPE_WEBHOOK_SECRET does not look like a Stripe signing secret");
  });
  check("the minimum card amount is set explicitly", "sale", () => {
    if (env.EVENTS_PAYMENT_MINIMUM_PENCE === undefined) {
      return fail("EVENTS_PAYMENT_MINIMUM_PENCE is unset (the development placeholder would apply)");
    }
    paymentMinimumPence(env);
    return true;
  });

  check("ticket email links to the live website", "sale", () => {
    const base = env.EVENTS_WEBSITE_BASE_URL?.trim();
    if (!base) return fail("EVENTS_WEBSITE_BASE_URL is not set");
    return https(base) || fail("EVENTS_WEBSITE_BASE_URL must be https");
  });
  check("ticket email is delivered through the website", "sale", () => {
    const mailer = resolveTicketMailer(env);
    if (!mailer) return fail("EVENTS_MAIL_TRANSPORT is not website");
    if (!https(env.EVENTS_MAIL_ENDPOINT)) return fail("EVENTS_MAIL_ENDPOINT must be https");
    if ((env.EVENTS_MAIL_INTERNAL_TOKEN?.trim().length ?? 0) < 24) return fail("EVENTS_MAIL_INTERNAL_TOKEN is missing or shorter than 24 characters");
    return true;
  });
  check("the buyer's email address is recorded for delivery", "sale", () =>
    (env.EVENTS_CONTACT_ASSERTION_TOKEN?.trim().length ?? 0) >= 24
      || fail("EVENTS_CONTACT_ASSERTION_TOKEN is missing or shorter than 24 characters"));
  check("an unknown email outcome is retried within the provider's window", "sale", () => {
    const raw = env.EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS;
    return (raw !== undefined && /^\d+$/.test(raw.trim()) && Number(raw) > 0)
      || fail("EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS is unset or 0");
  });

  check("the door can be prepared (production scanner timing)", "sale", () => {
    const timing = resolveScanningTiming(env);
    if (!timing) return fail("EVENTS_SCANNER_TIMING=production and its three values are not set");
    return timing.kind === "production" || fail(`EVENTS_SCANNER_TIMING is ${timing.kind}, not production`);
  });

  const runnable = checks.filter((c) => c.level === "run").every((c) => c.ok);
  const saleReady = runnable && checks.every((c) => c.ok);
  return { runnable, saleReady, checks };
}
