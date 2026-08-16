// Consent — the PURE parts of the /v1/consents contract.
//
// What is testable without a database: the server-owned document versions, the
// settings-change permission rule, the account-creation batch shape, and the
// state-based idempotency that makes a lost-response retry create no duplicate
// events. The service-role write and the append-only table are exercised
// against a real database, not here.

import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";
import {
  CONSENT_DOCUMENT_VERSIONS,
  accountCreationConsents,
  canonicalConsentRequest,
  computeSetupState,
  currentVersionFor,
  isPermittedSettingsChange,
  isVersionedConsent,
  validatePresentedConsents,
} from "@/lib/account/consent";

describe("document versions are server-owned", () => {
  it("versioned consents carry the current pinned version; product updates carries none", () => {
    expect(isVersionedConsent("TERMS_OF_USE")).toBe(true);
    expect(isVersionedConsent("PRIVACY_NOTICE")).toBe(true);
    expect(isVersionedConsent("PRODUCT_UPDATES")).toBe(false);

    expect(currentVersionFor("TERMS_OF_USE")).toBe(CONSENT_DOCUMENT_VERSIONS.TERMS_OF_USE);
    expect(currentVersionFor("PRIVACY_NOTICE")).toBe(CONSENT_DOCUMENT_VERSIONS.PRIVACY_NOTICE);
    expect(currentVersionFor("PRODUCT_UPDATES")).toBeNull();
  });
});

describe("a required consent can never be withdrawn through settings", () => {
  it("required consents may only be granted; product updates toggles either way", () => {
    expect(isPermittedSettingsChange("TERMS_OF_USE", "GRANTED")).toBe(true);
    expect(isPermittedSettingsChange("TERMS_OF_USE", "WITHDRAWN")).toBe(false);
    expect(isPermittedSettingsChange("PRIVACY_NOTICE", "WITHDRAWN")).toBe(false);
    expect(isPermittedSettingsChange("PRODUCT_UPDATES", "GRANTED")).toBe(true);
    expect(isPermittedSettingsChange("PRODUCT_UPDATES", "WITHDRAWN")).toBe(true);
  });
});

describe("account creation records both required consents plus a marketing answer", () => {
  it("records product updates either way, so declined is distinct from never-asked", () => {
    const declined = accountCreationConsents(false);
    const granted = accountCreationConsents(true);

    const marketing = (list: typeof declined) => list.find((c) => c.type === "PRODUCT_UPDATES");
    expect(marketing(declined)?.decision).toBe("WITHDRAWN");
    expect(marketing(granted)?.decision).toBe("GRANTED");

    for (const list of [declined, granted]) {
      const terms = list.find((c) => c.type === "TERMS_OF_USE");
      const privacy = list.find((c) => c.type === "PRIVACY_NOTICE");
      expect(terms?.decision).toBe("GRANTED");
      expect(privacy?.decision).toBe("GRANTED");
      expect(terms?.documentVersion).toBe(currentVersionFor("TERMS_OF_USE"));
      expect(privacy?.documentVersion).toBe(currentVersionFor("PRIVACY_NOTICE"));
    }
  });
});

describe("account readiness is server-computed, not a createdAt heuristic", () => {
  const currentTerms = { type: "TERMS_OF_USE" as const, decision: "GRANTED" as const, documentVersion: currentVersionFor("TERMS_OF_USE") };
  const currentPrivacy = { type: "PRIVACY_NOTICE" as const, decision: "GRANTED" as const, documentVersion: currentVersionFor("PRIVACY_NOTICE") };

  it("a name and both current consents means setupReady", () => {
    const s = computeSetupState("Ada Lovelace", [currentTerms, currentPrivacy]);
    expect(s).toEqual({ profileNameRequired: false, consentRequired: false, setupReady: true });
  });

  it("a missing name blocks readiness even with full consent", () => {
    expect(computeSetupState("", [currentTerms, currentPrivacy]).profileNameRequired).toBe(true);
    expect(computeSetupState("A", [currentTerms, currentPrivacy]).setupReady).toBe(false);
  });

  it("a SUPERSEDED consent version is not current consent", () => {
    const stale = { ...currentTerms, documentVersion: "2000-01-01" };
    const s = computeSetupState("Ada Lovelace", [stale, currentPrivacy]);
    expect(s.consentRequired).toBe(true);
    expect(s.setupReady).toBe(false);
  });

  it("no consent at all requires consent", () => {
    expect(computeSetupState("Ada Lovelace", []).consentRequired).toBe(true);
  });
});

describe("the canonical request identity includes type, decision AND version", () => {
  const v = currentVersionFor("TERMS_OF_USE");
  const vp = currentVersionFor("PRIVACY_NOTICE");

  it("the same SET hashes identically regardless of order", () => {
    const a = canonicalConsentRequest([
      { type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: v },
      { type: "PRIVACY_NOTICE", decision: "GRANTED", documentVersion: vp },
    ]);
    const b = canonicalConsentRequest([
      { type: "PRIVACY_NOTICE", decision: "GRANTED", documentVersion: vp },
      { type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: v },
    ]);
    expect(a).toBe(b);
  });

  it("a changed DECISION changes the identity (same key + different body = conflict)", () => {
    const granted = canonicalConsentRequest([{ type: "PRODUCT_UPDATES", decision: "GRANTED", documentVersion: null }]);
    const withdrawn = canonicalConsentRequest([{ type: "PRODUCT_UPDATES", decision: "WITHDRAWN", documentVersion: null }]);
    expect(granted).not.toBe(withdrawn);
  });

  it("a changed VERSION changes the identity (so a re-consent cannot replay)", () => {
    const current = canonicalConsentRequest([{ type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: v }]);
    const stale = canonicalConsentRequest([{ type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2000-01-01" }]);
    expect(current).not.toBe(stale);
  });

  it("the REAL SHA-256 request hash is 64 lowercase hex and moves with the version", () => {
    const sha = (items: Parameters<typeof canonicalConsentRequest>[0]) =>
      createHash("sha256").update(canonicalConsentRequest(items)).digest("hex");
    const current = sha([{ type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: v }]);
    const stale = sha([{ type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2000-01-01" }]);
    // The DB's account_idempotency_records.request_hash CHECK is exactly this shape.
    expect(current).toMatch(/^[0-9a-f]{64}$/);
    expect(stale).toMatch(/^[0-9a-f]{64}$/);
    // A superseded re-consent hashes differently, so it can never REPLAY the old one.
    expect(current).not.toBe(stale);
  });
});

describe("presented consents are validated purely, before any database call", () => {
  const v = currentVersionFor("TERMS_OF_USE");

  it("a well-formed batch at the current version is accepted", () => {
    expect(
      validatePresentedConsents([
        { type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: v ?? undefined },
        { type: "PRODUCT_UPDATES", decision: "WITHDRAWN" },
      ]),
    ).toBeNull();
  });

  it("a granted consent at a SUPERSEDED version is refused as SUPERSEDED (the reachable 409)", () => {
    expect(
      validatePresentedConsents([{ type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2000-01-01" }]),
    ).toBe("SUPERSEDED");
  });

  it("a granted versioned consent with NO version is MISSING_VERSION", () => {
    expect(validatePresentedConsents([{ type: "PRIVACY_NOTICE", decision: "GRANTED" }])).toBe("MISSING_VERSION");
  });

  it("withdrawing a required consent here is REQUIRED_WITHDRAWAL", () => {
    expect(validatePresentedConsents([{ type: "TERMS_OF_USE", decision: "WITHDRAWN" }])).toBe("REQUIRED_WITHDRAWAL");
  });

  it("a version on the unversioned product-updates consent is UNEXPECTED_VERSION", () => {
    expect(
      validatePresentedConsents([{ type: "PRODUCT_UPDATES", decision: "GRANTED", documentVersion: "2026-08-16" }]),
    ).toBe("UNEXPECTED_VERSION");
  });

  it("the same type twice is DUPLICATE_TYPE", () => {
    expect(
      validatePresentedConsents([
        { type: "PRODUCT_UPDATES", decision: "GRANTED" },
        { type: "PRODUCT_UPDATES", decision: "WITHDRAWN" },
      ]),
    ).toBe("DUPLICATE_TYPE");
  });
});
