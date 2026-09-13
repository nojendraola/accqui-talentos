import "server-only";
import { createHash, randomBytes } from "node:crypto";

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isPartnerInvitationToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export function hashPartnerInvitationToken(token: string): string {
  if (!isPartnerInvitationToken(token)) {
    throw new Error("Partner invitation token is invalid");
  }
  const pepper = process.env.REWARDS_PARTNER_INVITE_PEPPER;
  if (!pepper || pepper.length < 32) {
    throw new Error("REWARDS_PARTNER_INVITE_PEPPER is not configured");
  }
  return createHash("sha256").update(`${pepper}:${token}`).digest("hex");
}

/** Plaintext is returned once for delivery and must never be stored or logged. */
export function mintPartnerInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, tokenHash: hashPartnerInvitationToken(token) };
}
