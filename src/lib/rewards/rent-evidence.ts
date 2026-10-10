import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { z } from "zod";
import { RewardsApiCredentialError, rewardsApiBearerCredential } from "./api-credential";
import {
  RENT_EVIDENCE_MAX_BYTES,
  RENT_EVIDENCE_MEDIA_TYPES,
  rentEvidenceFields,
  type RentEvidenceMediaType,
} from "./rent-evidence-policy";

const result = z.object({
  id: z.uuid(), tenancyMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  status: z.enum(["processing", "verified", "more_information_required", "duplicate", "not_eligible", "technical_failure"]),
  decisionCode: z.string(), pointsAwarded: z.number().int().min(0), createdAt: z.string(),
});
const list = z.object({ items: z.array(result).max(24) });
export type RentEvidenceResult = z.infer<typeof result>;

/** Kept for existing callers; the shared policy module is the source of truth. */
export const rentEvidenceInput = rentEvidenceFields;

/**
 * Stable, renter-safe failure classes. Downstream bodies are never forwarded:
 * they can contain internal decision detail that must not reach the browser.
 */
export type RentEvidenceFailureCode =
  | "disabled"
  | "paused"
  | "invalid_file"
  | "authentication"
  | "conflict"
  | "rate_limited"
  | "too_large"
  | "unavailable";

export class RentEvidenceError extends Error {
  readonly code: RentEvidenceFailureCode;
  constructor(code: RentEvidenceFailureCode, message: string) {
    super(message);
    this.name = "RentEvidenceError";
    this.code = code;
  }
}

export function isRentEvidenceEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_RENT_EVIDENCE_ENABLED === "true";
}

/**
 * Reversible stop on NEW uploads while rent evidence stays enabled, so members
 * keep seeing their history. Only the exact string "true" pauses, and only when
 * rent evidence itself is enabled; unset or any other value changes nothing.
 */
export function isRentEvidenceUploadsPaused(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return isRentEvidenceEnabled(env) && env.REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED === "true";
}

/**
 * The declared MIME type is chosen by the browser, so it is only a hint. The
 * leading bytes must agree with it before the document leaves this server.
 */
export function sniffRentEvidenceType(bytes: Uint8Array): RentEvidenceMediaType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  if (bytes.length >= 5 && [0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => bytes[i] === b)) return "application/pdf";
  return null;
}

async function credentials(): Promise<{ origin: string; token: string }> {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new RentEvidenceError("unavailable", "Rewards service is not configured");
  const url = new URL(raw);
  if ((process.env.NODE_ENV === "production" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
    throw new RentEvidenceError("unavailable", "Rewards service configuration is invalid");
  }
  try {
    return { origin: url.origin, token: await rewardsApiBearerCredential() };
  } catch (error) {
    if (error instanceof RewardsApiCredentialError && error.reason === "unauthenticated") {
      throw new RentEvidenceError("authentication", "Sign in again");
    }
    throw new RentEvidenceError("unavailable", "Rewards authentication is unavailable");
  }
}

export async function getRentEvidenceHistory(): Promise<RentEvidenceResult[]> {
  if (!isRentEvidenceEnabled()) return [];
  const { origin, token } = await credentials();
  const response = await rewardsApiFetch(`${origin}/v1/rent/evidence-submissions`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Rent evidence history is unavailable");
  return list.parse(await response.json()).items;
}

/** Only the machine-readable code is read; the downstream message is discarded. */
async function downstreamCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { code?: unknown };
    return typeof body.code === "string" && /^[a-z][a-z_]{2,47}$/.test(body.code) ? body.code : undefined;
  } catch {
    return undefined;
  }
}

function failureFor(status: number, code: string | undefined): RentEvidenceError {
  // The API answers 503 web_write_unavailable when its `rent` write capability
  // is removed: the same pause, enforced on the API side.
  if (status === 503 && code === "web_write_unavailable") return new RentEvidenceError("paused", "Rent uploads are paused");
  if (status === 401 || status === 403) return new RentEvidenceError("authentication", "Sign in again");
  if (status === 409) return new RentEvidenceError("conflict", "Rent evidence could not be submitted");
  if (status === 413) return new RentEvidenceError("too_large", "Rent evidence could not be submitted");
  if (status === 429) return new RentEvidenceError("rate_limited", "Rent evidence could not be submitted");
  if (status === 400 || status === 415 || status === 422) return new RentEvidenceError("invalid_file", "Rent evidence could not be submitted");
  return new RentEvidenceError("unavailable", "Rent evidence could not be submitted");
}

/**
 * Submit one document. `idempotencyKey` must be stable for a retry of the SAME
 * fields and bytes: the Rewards API replays the original decision instead of
 * running verification (and any award) a second time.
 */
export async function submitRentEvidence(
  fields: z.infer<typeof rentEvidenceFields>,
  file: File,
  idempotencyKey: string,
): Promise<RentEvidenceResult> {
  if (!isRentEvidenceEnabled()) throw new RentEvidenceError("disabled", "Rent evidence is not enabled");
  if (isRentEvidenceUploadsPaused()) throw new RentEvidenceError("paused", "Rent uploads are paused");
  if (!z.uuid().safeParse(idempotencyKey).success) throw new RentEvidenceError("invalid_file", "Refresh the page and try again");
  if (!(RENT_EVIDENCE_MEDIA_TYPES as readonly string[]).includes(file.type) || file.size < 1 || file.size > RENT_EVIDENCE_MAX_BYTES) {
    throw new RentEvidenceError("invalid_file", "Choose a JPG, PNG or PDF under 8 MB");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (sniffRentEvidenceType(bytes) !== file.type) {
    throw new RentEvidenceError("invalid_file", "Choose a JPG, PNG or PDF under 8 MB");
  }
  const { origin, token } = await credentials();
  let response: Response;
  try {
    response = await rewardsApiFetch(`${origin}/v1/rent/evidence-submissions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`, "content-type": file.type, "idempotency-key": idempotencyKey,
        "x-rent-tenancy-month": fields.tenancyMonth, "x-rent-payment-date": fields.paymentDate,
        "x-rent-amount-pence": String(Math.round(fields.amountPounds * 100)),
        "x-rent-recipient-type": fields.recipientType, "x-rent-payer-type": fields.payerType,
        "x-rent-recipient-name": fields.recipientName,
      },
      body: bytes, cache: "no-store", signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new RentEvidenceError("unavailable", "Rent evidence could not be submitted");
  }
  if (!response.ok) throw failureFor(response.status, await downstreamCode(response));
  return result.parse(await response.json());
}
