import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

const oidcClient = new OAuth2Client();

function fixedLengthMatch(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

function bearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
}

/**
 * Authorise a background schedule without placing a long-lived shared secret
 * in Cloud Scheduler. GCP jobs use a short-lived Google-signed OIDC token,
 * exact audience and exact service-account email. CRON_SECRET remains as a
 * rollback path while Netlify schedules are still available.
 */
export async function authorizeCronRequest(request: Request): Promise<boolean> {
  const token = bearerToken(request);
  if (!token) return false;

  const legacySecret = process.env.CRON_SECRET;
  if (legacySecret && fixedLengthMatch(token, legacySecret)) return true;

  const audience = process.env.GCP_SCHEDULER_AUDIENCE;
  const expectedEmail = process.env.GCP_SCHEDULER_SERVICE_ACCOUNT;
  if (!audience || !expectedEmail) return false;

  try {
    const ticket = await oidcClient.verifyIdToken({ idToken: token, audience });
    const payload = ticket.getPayload();
    return payload?.email === expectedEmail && payload.email_verified === true;
  } catch {
    return false;
  }
}
