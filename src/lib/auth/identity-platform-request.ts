import "server-only";

import { randomBytes, timingSafeEqual } from "node:crypto";

import type { IdentityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";

export interface IdentityPlatformRequestLike {
  headers: { get(name: string): string | null };
  cookies: { get(name: string): { value: string } | undefined };
}

const CSRF_TOKEN_BYTES = 32;
const CSRF_TOKEN_LENGTH = 43;

export function newIdentityPlatformCsrfToken(): string {
  return randomBytes(CSRF_TOKEN_BYTES).toString("base64url");
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  return timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

export function hasAllowedIdentityPlatformOrigin(
  request: IdentityPlatformRequestLike,
  config: IdentityPlatformSessionConfig,
): boolean {
  const origin = request.headers.get("origin");
  if (origin !== config.origin) return false;

  const fetchSite = request.headers.get("sec-fetch-site");
  return fetchSite === null || fetchSite === "same-origin";
}

/** Exact-origin plus one-time double-submit token validation for cookie creation. */
export function canCreateIdentityPlatformSession(
  request: IdentityPlatformRequestLike,
  config: IdentityPlatformSessionConfig,
): boolean {
  if (!hasAllowedIdentityPlatformOrigin(request, config)) return false;

  const supplied = request.headers.get("x-csrf-token") ?? "";
  const cookie = request.cookies.get(config.csrfCookieName)?.value ?? "";
  if (
    supplied.length !== CSRF_TOKEN_LENGTH ||
    cookie.length !== CSRF_TOKEN_LENGTH ||
    !/^[A-Za-z0-9_-]+$/.test(supplied) ||
    !/^[A-Za-z0-9_-]+$/.test(cookie)
  ) {
    return false;
  }
  return safeEqual(supplied, cookie);
}
