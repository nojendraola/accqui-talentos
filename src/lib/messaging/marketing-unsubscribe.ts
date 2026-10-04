import "server-only";

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { MarketingBoundaryError, marketingEmail, marketingSurface, type MarketingEnvironment, type MarketingSuppressionRepository } from "./marketing-contract";
import { marketingSuppressionRepository } from "./marketing-suppression";

const DOMAIN = "accqui:rewards:promotional-email:unsubscribe:v1";
const MAX_LIFETIME_SECONDS = 365 * 24 * 60 * 60;
const TOKEN = /^rmu1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/;
function configuration(env: MarketingEnvironment) {
  if (marketingSurface(env) !== "rewards") throw new MarketingBoundaryError();
  const origin = new URL(env.REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN ?? "");
  if (origin.protocol !== "https:" || origin.port || origin.origin !== env.REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN
    || origin.username || origin.password) throw new MarketingBoundaryError();
  const raw = env.REWARDS_MARKETING_UNSUBSCRIBE_KEY;
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw)) throw new MarketingBoundaryError();
  const key = Buffer.from(raw, "base64url");
  if (key.length !== 32 || key.toString("base64url") !== raw) throw new MarketingBoundaryError();
  return {
    origin: origin.origin,
    encryption: Buffer.from(hkdfSync("sha256", key, "", `${DOMAIN}:encrypt`, 32)),
    signing: Buffer.from(hkdfSync("sha256", key, "", `${DOMAIN}:sign`, 32)),
  };
}
function decode(value: string): Buffer {
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value) throw new MarketingBoundaryError();
  return bytes;
}

/** Opaque authenticated/signed capability: email is encrypted, not exposed in
 * a base64 JSON URL. Key stays server-only; token authorizes opt-out ONLY. */
export function createMarketingUnsubscribeUrl(email: string, env: MarketingEnvironment = process.env, now = Date.now()): string {
  try {
    const config = configuration(env);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", config.encryption, iv);
    cipher.setAAD(Buffer.from(`${DOMAIN}:${config.origin}`));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify({
      purpose: "promotional_email", audience: config.origin, email: marketingEmail(email),
      expiresAt: Math.floor(now / 1000) + MAX_LIFETIME_SECONDS,
    }), "utf8"), cipher.final()]);
    const unsigned = `rmu1.${iv.toString("base64url")}.${encrypted.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}`;
    const signature = createHmac("sha256", config.signing).update(unsigned).digest("base64url");
    return `${config.origin}/unsubscribe?token=${unsigned}.${signature}`;
  } catch { throw new MarketingBoundaryError(); }
}

export function readMarketingUnsubscribeToken(token: string, env: MarketingEnvironment = process.env, now = Date.now()): string {
  try {
    const config = configuration(env);
    if (typeof token !== "string" || !TOKEN.test(token)) throw new MarketingBoundaryError();
    const parts = token.split(".");
    const unsigned = parts.slice(0, 4).join(".");
    const signature = decode(parts[4]!);
    const expected = createHmac("sha256", config.signing).update(unsigned).digest();
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) throw new MarketingBoundaryError();
    const decipher = createDecipheriv("aes-256-gcm", config.encryption, decode(parts[1]!));
    decipher.setAAD(Buffer.from(`${DOMAIN}:${config.origin}`));
    decipher.setAuthTag(decode(parts[3]!));
    const payload = JSON.parse(Buffer.concat([decipher.update(decode(parts[2]!)), decipher.final()]).toString("utf8"));
    const seconds = Math.floor(now / 1000);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)
      || Object.keys(payload).sort().join(",") !== "audience,email,expiresAt,purpose"
      || payload.purpose !== "promotional_email" || payload.audience !== config.origin
      || !Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= seconds
      || payload.expiresAt > seconds + MAX_LIFETIME_SECONDS) throw new MarketingBoundaryError();
    return marketingEmail(payload.email);
  } catch { throw new MarketingBoundaryError(); }
}

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
export function marketingUnsubscribeEntry(request: Request, env: MarketingEnvironment = process.env): Response {
  try {
    const config = configuration(env);
    const url = new URL(request.url);
    if (url.origin !== config.origin) throw new MarketingBoundaryError();
    const token = url.searchParams.get("token");
    if ([...url.searchParams.keys()].join(",") !== "token" || !token || !TOKEN.test(token)) {
      return Response.json({ status: "invalid" }, { status: 400, headers: PRIVATE_HEADERS });
    }
    url.pathname = "/unsubscribe";
    url.hash = "";
    return new Response(null, { status: 303, headers: { ...PRIVATE_HEADERS, Location: url.href } });
  } catch { return Response.json({ status: "unavailable" }, { status: 503, headers: PRIVATE_HEADERS }); }
}

export function createMarketingUnsubscribeHandler(dependencies: {
  environment?: () => MarketingEnvironment;
  repository?: () => MarketingSuppressionRepository;
} = {}) {
  return async (request: Request): Promise<Response> => {
    const reply = (status: number, state: "unsubscribed" | "invalid" | "unavailable") => {
      if (request.headers.get("accept")?.includes("text/html")) {
        const message = state === "unsubscribed"
          ? "Promotional emails are now suppressed. Requested tickets, security and account messages are independent."
          : "We could not confirm this change. Please contact support@accqui.com for help.";
        return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email preferences · Accqui</title><style>
          :root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f7f5ef;color:#10111f;font:1rem/1.6 system-ui,sans-serif}main{max-width:44rem;margin:auto;padding:clamp(1.5rem,6vw,4rem)}.brand{width:8rem;height:auto;margin:1rem 0 3rem}.panel{background:#fff;border:1px solid #d7d8dd;border-radius:1.75rem;padding:clamp(1.5rem,5vw,3rem);animation:arrive .45s ease-out}.label{text-transform:uppercase;letter-spacing:.14em;font-size:.75rem;font-weight:700;color:#216853}h1{font-size:clamp(1.75rem,5vw,2.75rem);letter-spacing:-.04em;line-height:1.15;margin:.75rem 0 1.5rem}p{max-width:35rem}a{color:#216853;text-underline-offset:.2em}a:focus-visible{outline:3px solid #216853;outline-offset:5px}@keyframes arrive{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.panel{animation:none}}
          </style></head><body><main><img class="brand" src="/logo-lockup-ink.png" alt="Accqui"><section class="panel" aria-labelledby="preferences-title"><p class="label">Your choices, respected</p><h1 id="preferences-title">${state === "unsubscribed" ? "Promotional emails stopped." : "We couldn't confirm that change."}</h1><p>${message}</p><p>Need a hand? <a href="mailto:support@accqui.com">Contact Accqui support</a>.</p></section></main></body></html>`, {
          status, headers: { ...PRIVATE_HEADERS, "Content-Type": "text/html; charset=utf-8" },
        });
      }
      return Response.json({ status: state }, { status, headers: PRIVATE_HEADERS });
    };
    let env: MarketingEnvironment;
    try { env = (dependencies.environment ?? (() => process.env))(); configuration(env); }
    catch { return reply(503, "unavailable"); }
    let email: string;
    try {
      const url = new URL(request.url);
      const keys = [...url.searchParams.keys()];
      if (url.origin !== env.REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN || keys.length !== 1 || keys[0] !== "token") throw new MarketingBoundaryError();
      email = readMarketingUnsubscribeToken(url.searchParams.get("token")!, env);
    } catch { return reply(400, "invalid"); }
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...PRIVATE_HEADERS, Allow: "POST" } });
    try {
      const repository = (dependencies.repository ?? (() => marketingSuppressionRepository(env)))();
      // Read capability BEFORE writing; absence/partial contracts fail closed.
      const before = await repository.marketingSuppressionStatus(email);
      if (before.contractVersion !== 1 || typeof before.suppressed !== "boolean") throw new MarketingBoundaryError();
      await repository.suppressMarketingEmail(email);
      const after = await repository.marketingSuppressionStatus(email);
      if (after.contractVersion !== 1 || after.suppressed !== true) throw new MarketingBoundaryError();
      return reply(200, "unsubscribed");
    } catch { return reply(503, "unavailable"); }
  };
}

export const handleMarketingUnsubscribe = createMarketingUnsubscribeHandler();
