import "server-only";

export type MarketingEnvironment = Readonly<Record<string, string | undefined>>;
export type MarketingSurface = "rewards" | "legacy" | "invalid";

/** Do not let an inconsistent Rewards build fall through to legacy authority. */
export function marketingSurface(env: MarketingEnvironment): MarketingSurface {
  const server = env.ACCQUI_PRODUCT_SURFACE;
  const browser = env.NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE;
  if (server?.trim().toLowerCase() === "rewards" || browser?.trim().toLowerCase() === "rewards") {
    return server === "rewards" && browser === "rewards" ? "rewards" : "invalid";
  }
  return "legacy";
}

export function marketingEmail(value: unknown): string {
  if (typeof value !== "string" || value.length > 254 || /[\s\x00-\x1f\x7f]/u.test(value.trim())
    || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/u.test(value.trim())) throw new MarketingBoundaryError();
  return value.trim().toLowerCase();
}

export class MarketingBoundaryError extends Error {
  constructor() {
    super("Email preferences could not be confirmed.");
    this.name = "MarketingBoundaryError";
  }
}

// Server-owned classification, never a row var or an admin-supplied boolean.
// Mixed/research/invitation content is refused until explicitly reviewed.
const ESSENTIAL = new Set([
  "application-received", "interview-invite", "interview-confirmed", "interview-cancelled",
  "magic-link", "password-reset", "verify-email", "candidate-feedback", "otp-code",
  "admin-invite", "welcome-temp-password", "renting-review-thanks", "story-thanks",
  "events-tickets", "offer-vouchers", "application-not-selected", "application-waitlisted",
  "record-created", "application-follow-up", "application-status-update",
]);
const MARKETING = new Set(["heard-edition", "beta-invite", "rewards-promotion-v1"]);
export function messagingPurpose(templateKey: string): "essential" | "marketing" | "unreviewed" {
  if (ESSENTIAL.has(templateKey)) return "essential";
  return MARKETING.has(templateKey) ? "marketing" : "unreviewed";
}

/** Version 1 requires durable marketing-only opt-outs, hard suppression still
 * blocking marketing, and essential reads independent of marketing opt-outs.
 * Parent owns the reviewed GCP SQL functions/grants; legacy adapters do not. */
export interface MarketingSuppressionRepository {
  marketingSuppressionStatus(email: string): Promise<{ contractVersion: 1; suppressed: boolean }>;
  suppressMarketingEmail(email: string): Promise<void>;
}

/** Trusted background bridge must resolve the SAME recipient/member and current
 * approved document before answering. No email-based identity linking, queued
 * grant, member session borrowing, or direct worker consent-table access. */
export type MarketingConsentPermission = Readonly<{
  memberId: string;
  recipient: string;
  purpose: "promotional_email";
  documentSet: string;
  currentApprovedGrant: boolean;
}>;
export type MarketingPermissionReader = (input: Readonly<{
  recipient: string; entityType: string | null; entityId: string | null; documentSet: string;
}>) => Promise<MarketingConsentPermission>;
