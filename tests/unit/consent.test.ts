// Consent — the PURE parts of the /v1/consents contract.
//
// What is testable without a database: the server-owned document versions, the
// settings-change permission rule, the account-creation batch shape, and the
// state-based idempotency that makes a lost-response retry create no duplicate
// events. The service-role write and the append-only table are exercised
// against a real database, not here.

import { describe, expect, it } from "vitest";
import {
  CONSENT_DOCUMENT_VERSIONS,
  accountCreationConsents,
  consentsToRecord,
  currentVersionFor,
  isPermittedSettingsChange,
  isVersionedConsent,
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

describe("state-based idempotency (a retry creates no duplicate events)", () => {
  const creation = [
    { type: "TERMS_OF_USE" as const, decision: "GRANTED" as const },
    { type: "PRIVACY_NOTICE" as const, decision: "GRANTED" as const },
    { type: "PRODUCT_UPDATES" as const, decision: "WITHDRAWN" as const },
  ];

  it("the first submission records every decision", () => {
    expect(consentsToRecord([], creation)).toHaveLength(3);
  });

  it("re-POSTing the identical batch records NOTHING", () => {
    const current = consentsToRecord([], creation); // now the latest state
    expect(consentsToRecord(current, creation)).toHaveLength(0);
  });

  it("a genuine change (product updates granted) is a new event", () => {
    const current = consentsToRecord([], creation);
    const change = [{ type: "PRODUCT_UPDATES" as const, decision: "GRANTED" as const }];
    const rows = consentsToRecord(current, change);
    expect(rows).toEqual([
      { type: "PRODUCT_UPDATES", decision: "GRANTED", documentVersion: null },
    ]);
  });

  it("re-consent to a NEW document version IS recorded, not skipped", () => {
    // Same GRANTED decision, but the recorded version is superseded.
    const stale = [
      { type: "TERMS_OF_USE" as const, decision: "GRANTED" as const, documentVersion: "2000-01-01" },
    ];
    const rows = consentsToRecord(stale, [{ type: "TERMS_OF_USE", decision: "GRANTED" }]);
    expect(rows).toEqual([
      { type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: currentVersionFor("TERMS_OF_USE") },
    ]);
  });
});
