import { describe, expect, it } from "vitest";
import { evaluateRewardsEssentialMail } from "@/lib/messaging/rewards-essential-mail-policy";

type PolicyRow = Parameters<typeof evaluateRewardsEssentialMail>[0];
type PolicyConfig = Parameters<typeof evaluateRewardsEssentialMail>[1];

const NOW = new Date("2026-10-07T12:00:00.000Z");
const ACTIVATED_AT = "2026-10-07T10:00:00.000Z";
const DAY_MS = 24 * 60 * 60 * 1_000;
const RUNTIME_USER = "accqui-platform-runtime-prod@accqui-rewards-production.iam";

const ENABLED_CONFIG: PolicyConfig = Object.freeze({
  ACCQUI_PRODUCT_SURFACE: "rewards",
  NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql",
  ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true",
  ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
  ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "true",
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
  ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
  ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_PLATFORM_SQL_INSTANCE:
    "accqui-rewards-production:europe-west2:accqui-platform-production",
  ACCQUI_PLATFORM_SQL_USER: RUNTIME_USER,
  OUTBOX_ENABLED: "false",
  REWARDS_ESSENTIAL_MAIL_ENABLED: "true",
  REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: ACTIVATED_AT,
});

function row(patch: Partial<PolicyRow> = {}): PolicyRow {
  return {
    templateKey: "offer-vouchers",
    entityType: "offer_recipient",
    entityId: "10000000-0000-4000-8000-000000000001",
    createdAt: "2026-10-07T11:55:00.000Z",
    scheduledFor: "2026-10-07T11:59:00.000Z",
    status: "queued",
    attempts: 0,
    sentAt: null,
    previousDelivery: "none",
    ...patch,
  };
}

function config(patch: PolicyConfig = {}): PolicyConfig {
  return { ...ENABLED_CONFIG, ...patch };
}

function evaluate(input: PolicyRow = row(), settings: PolicyConfig = ENABLED_CONFIG) {
  return evaluateRewardsEssentialMail(input, settings, NOW);
}

describe("Rewards essential mail policy: dedicated activation", () => {
  it("allows only a fresh pre-claim voucher row with the shared outbox disabled", () => {
    expect(evaluate()).toEqual({ allowed: true, reason: "allowed" });
    expect(ENABLED_CONFIG.OUTBOX_ENABLED).toBe("false");
  });

  it("defaults off when configuration is absent", () => {
    expect(evaluate(row(), {})).toEqual({ allowed: false, reason: "defaults_disabled" });
  });

  it.each([undefined, "false", "TRUE", "1", " true", "true ", ""])(
    "requires the exact server essential-mail gate (%s)",
    (value) => {
      expect(evaluate(row(), config({ REWARDS_ESSENTIAL_MAIL_ENABLED: value })))
        .toEqual({ allowed: false, reason: "defaults_disabled" });
    },
  );

  const requiredGates = [
    ["ACCQUI_PRODUCT_SURFACE", "careers"],
    ["NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "main"],
    ["ACCQUI_REWARDS_MESSAGING_STORE", "supabase"],
    ["ACCQUI_MESSAGING_CLOUDSQL_ENABLED", "false"],
    ["ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED", "false"],
    ["ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED", "false"],
    ["GOOGLE_CLOUD_PROJECT", "other-project"],
    ["ACCQUI_DEPLOYMENT_ENVIRONMENT", "staging"],
    ["ACCQUI_PLATFORM_SQL_DATABASE", "other_database"],
    ["ACCQUI_PLATFORM_SQL_INSTANCE", "accqui-rewards-production:europe-west2:accqui-platform-staging"],
    ["ACCQUI_PLATFORM_SQL_USER", "unapproved-runtime"],
  ] as const;

  it.each(requiredGates)("refuses a missing %s gate", (key) => {
    expect(evaluate(row(), config({ [key]: undefined })))
      .toEqual({ allowed: false, reason: "configuration_invalid" });
  });

  it.each(requiredGates)("refuses an incorrect %s gate", (key, value) => {
    expect(evaluate(row(), config({ [key]: value })))
      .toEqual({ allowed: false, reason: "configuration_invalid" });
  });

  it.each([
    { ACCQUI_PRODUCT_SURFACE: "Rewards" },
    { NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: " rewards" },
    { ACCQUI_REWARDS_MESSAGING_STORE: "CLOUD-SQL" },
    { ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "TRUE" },
    { ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true " },
    { ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "1" },
    { ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west1:accqui-platform-production" },
  ])("does not normalize authority gates other than the IAM user", (patch) => {
    expect(evaluate(row(), config(patch)))
      .toEqual({ allowed: false, reason: "configuration_invalid" });
  });

  it.each([RUNTIME_USER, `${RUNTIME_USER}.gserviceaccount.com`, ` ${RUNTIME_USER}.gserviceaccount.com `])(
    "accepts the pinned runtime IAM user after documented normalization",
    (value) => {
      expect(evaluate(row(), config({ ACCQUI_PLATFORM_SQL_USER: value })))
        .toEqual({ allowed: true, reason: "allowed" });
    },
  );

  it("refuses activation while the shared legacy outbox gate is enabled", () => {
    expect(evaluate(row(), config({ OUTBOX_ENABLED: "true" })))
      .toEqual({ allowed: false, reason: "configuration_invalid" });
  });

  it("cannot use a public essential-mail flag to enable an absent server gate", () => {
    expect(evaluate(row(), config({
      REWARDS_ESSENTIAL_MAIL_ENABLED: undefined,
      NEXT_PUBLIC_REWARDS_ESSENTIAL_MAIL_ENABLED: "true",
    }))).toEqual({ allowed: false, reason: "defaults_disabled" });
  });

  it("cannot substitute public selector or authority flags for server gates", () => {
    expect(evaluate(row(), config({
      ACCQUI_REWARDS_MESSAGING_STORE: undefined,
      NEXT_PUBLIC_ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql",
      NEXT_PUBLIC_ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
      NEXT_PUBLIC_ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "true",
    }))).toEqual({ allowed: false, reason: "configuration_invalid" });
  });
});

describe("Rewards essential mail policy: reviewed template and provenance", () => {
  it.each([
    "heard-edition", "beta-invite", "rewards-promotion-v1",
    "application-received", "interview-invite", "interview-confirmed",
    "application-status-update", "application-follow-up", "candidate-feedback",
    "magic-link", "password-reset", "verify-email", "otp-code", "admin-invite",
    "welcome-temp-password", "waitlist-welcome", "record-created",
    "renting-review-thanks", "story-thanks",
    "rewards-rent-decision", "rewards-account-notice", "unknown-template",
    "Offer-vouchers", " offer-vouchers", "offer-vouchers ", "offer-vouchers-v2", "",
  ])("refuses the unreviewed template %s even with Rewards provenance", (templateKey) => {
    expect(evaluate(row({ templateKey })))
      .toEqual({ allowed: false, reason: "template_unreviewed" });
  });

  it.each([null, "", "applicant", "member", "offer", "offer-recipient", "offer_recipient "])(
    "requires the exact voucher entity type (%s)",
    (entityType) => {
      expect(evaluate(row({ entityType })))
        .toEqual({ allowed: false, reason: "provenance_invalid" });
    },
  );

  it.each([
    null, "", "not-a-uuid", "10000000-0000-4000-8000",
    "10000000-0000-4000-8000-000000000001-extra",
    " 10000000-0000-4000-8000-000000000001",
    "10000000-0000-4000-8000-000000000001 ",
  ])("requires a bounded UUID entity ID (%s)", (entityId) => {
    expect(evaluate(row({ entityId })))
      .toEqual({ allowed: false, reason: "provenance_invalid" });
  });

  it("does not let recipient, vars or claimed approval turn marketing into essential mail", () => {
    const untrustedInput = {
      ...row({ templateKey: "rewards-promotion-v1" }),
      toEmail: "untrusted-input",
      recipientVerified: true,
      allowed: true,
      reason: "allowed",
      vars: { essential: true, approved: true, productSurface: "rewards", allowSend: true },
    };
    expect(evaluate(untrustedInput))
      .toEqual({ allowed: false, reason: "template_unreviewed" });
  });

  it("does not let vars replace missing server-owned entity provenance", () => {
    const untrustedInput = {
      ...row({ entityType: null, entityId: null }),
      vars: { entityType: "offer_recipient", entityId: row().entityId, recipientVerified: true },
    };
    expect(evaluate(untrustedInput))
      .toEqual({ allowed: false, reason: "provenance_invalid" });
  });
});

describe("Rewards essential mail policy: activation cutoff and fixed freshness", () => {
  it.each([undefined, "", "not-a-date", "2026-10-07T13:00:00.000Z"])(
    "requires a valid explicit activation cutoff no later than now (%s)",
    (value) => {
      expect(evaluate(row(), config({ REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: value })))
        .toEqual({ allowed: false, reason: "configuration_invalid" });
    },
  );

  it("does not let a public cutoff replace the absent server cutoff", () => {
    expect(evaluate(row(), config({
      REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: undefined,
      NEXT_PUBLIC_REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: ACTIVATED_AT,
    }))).toEqual({ allowed: false, reason: "configuration_invalid" });
  });

  it("refuses a pre-activation creation even when its delivery was recently scheduled", () => {
    expect(evaluate(row({ createdAt: "2026-10-07T09:59:59.999Z" })))
      .toEqual({ allowed: false, reason: "before_activation" });
  });

  it("accepts creation exactly at the activation cutoff", () => {
    expect(evaluate(row({ createdAt: ACTIVATED_AT })))
      .toEqual({ allowed: true, reason: "allowed" });
  });

  it.each(["createdAt", "scheduledFor"] as const)("refuses an invalid %s timestamp", (key) => {
    for (const value of ["", "not-a-date"]) {
      expect(evaluate(row({ [key]: value })))
        .toEqual({ allowed: false, reason: "timestamp_invalid" });
    }
  });

  it("refuses an invalid injected clock", () => {
    expect(evaluateRewardsEssentialMail(row(), ENABLED_CONFIG, new Date(Number.NaN)))
      .toEqual({ allowed: false, reason: "configuration_invalid" });
  });

  it.each(["createdAt", "scheduledFor"] as const)("refuses a future %s timestamp", (key) => {
    const decision = evaluate(row({ [key]: "2026-10-07T12:00:00.001Z" }));
    expect(decision.allowed).toBe(false);
    expect(["timestamp_invalid", "not_fresh"]).toContain(decision.reason);
  });

  it("accepts a current row scheduled exactly at now", () => {
    expect(evaluate(row({ scheduledFor: NOW.toISOString() })))
      .toEqual({ allowed: true, reason: "allowed" });
  });

  const olderActivation = config({ REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: "2026-10-01T00:00:00.000Z" });
  const ageBoundary = new Date(NOW.getTime() - DAY_MS).toISOString();
  const staleTimestamp = new Date(NOW.getTime() - DAY_MS - 1).toISOString();

  it("accepts timestamps exactly 24 hours old when they were created after activation", () => {
    expect(evaluate(row({ createdAt: ageBoundary, scheduledFor: ageBoundary }), olderActivation))
      .toEqual({ allowed: true, reason: "allowed" });
  });

  it("refuses creation older than 24 hours despite recent scheduling", () => {
    expect(evaluate(row({ createdAt: staleTimestamp }), olderActivation))
      .toEqual({ allowed: false, reason: "stale" });
  });

  it("refuses scheduling older than 24 hours independently of creation age", () => {
    expect(evaluate(row({ createdAt: ageBoundary, scheduledFor: staleTimestamp }), olderActivation))
      .toEqual({ allowed: false, reason: "stale" });
  });

  it("cannot widen the fixed freshness window through server or public age settings", () => {
    expect(evaluate(row({ createdAt: staleTimestamp }), {
      ...olderActivation,
      REWARDS_ESSENTIAL_MAIL_MAX_AGE_SECONDS: "999999999",
      NEXT_PUBLIC_REWARDS_ESSENTIAL_MAIL_MAX_AGE_SECONDS: "999999999",
    })).toEqual({ allowed: false, reason: "stale" });
  });
});

describe("Rewards essential mail policy: no replay or uncertain retry", () => {
  it.each(["sending", "processing", "failed", "unknown", "sent", "cancelled", "pending", "", "QUEUED"])(
    "refuses the non-fresh status %s",
    (status) => {
      const decision = evaluate(row({ status }));
      expect(decision.allowed).toBe(false);
      expect(["not_fresh", "previous_delivery"]).toContain(decision.reason);
    },
  );

  it.each([1, 2, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "requires exactly zero previous attempts (%s)",
    (attempts) => {
      expect(evaluate(row({ attempts })))
        .toEqual({ allowed: false, reason: "not_fresh" });
    },
  );

  it.each([undefined, null, "0", false])("does not coerce malformed attempt metadata (%s)", (attempts) => {
    const malformed = { ...row(), attempts } as unknown as PolicyRow;
    expect(evaluate(malformed)).toEqual({ allowed: false, reason: "not_fresh" });
  });

  it.each(["sent", "unknown"] as const)("refuses authoritative previous delivery %s", (previousDelivery) => {
    expect(evaluate(row({ previousDelivery })))
      .toEqual({ allowed: false, reason: "previous_delivery" });
  });

  it.each([undefined, null, "failed", "NONE"])("does not assume absent or unrecognized history means never sent (%s)", (previousDelivery) => {
    const malformed = { ...row(), previousDelivery } as unknown as PolicyRow;
    expect(evaluate(malformed)).toEqual({ allowed: false, reason: "previous_delivery" });
  });

  it("refuses a durable sent timestamp even if status and attempts were reset", () => {
    expect(evaluate(row({ sentAt: "2026-10-07T11:59:00.000Z" })))
      .toEqual({ allowed: false, reason: "not_fresh" });
  });

  it("does not interpret missing sent metadata as proof of no delivery", () => {
    const malformed = { ...row(), sentAt: undefined } as unknown as PolicyRow;
    expect(evaluate(malformed)).toEqual({ allowed: false, reason: "not_fresh" });
  });

  it("does not let row vars overwrite zero-attempt or never-delivered checks", () => {
    const untrustedInput = {
      ...row({ previousDelivery: "unknown" }),
      vars: { previousDelivery: "none", attempts: 0, status: "queued", retryApproved: true },
    };
    expect(evaluate(untrustedInput))
      .toEqual({ allowed: false, reason: "previous_delivery" });
  });

  it("returns a deterministic decision without mutating its inputs", () => {
    const input = Object.freeze(row());
    const settings = Object.freeze(config());
    const clock = new Date(NOW);
    const timeBefore = clock.getTime();
    expect(evaluateRewardsEssentialMail(input, settings, clock))
      .toEqual({ allowed: true, reason: "allowed" });
    expect(evaluateRewardsEssentialMail(input, settings, clock))
      .toEqual({ allowed: true, reason: "allowed" });
    expect(input).toEqual(row());
    expect(settings).toEqual(ENABLED_CONFIG);
    expect(clock.getTime()).toBe(timeBefore);
  });
});
