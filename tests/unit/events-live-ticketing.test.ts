// Live-site copy is decided by the same build setting as the scanner's trust
// domain, and each ticket's label by that ticket's own trust domain.
//
// Pure logic only: this proves the decisions, not what a rendered page shows.

import { describe, expect, it } from "vitest";
import { isLiveTicketing, ticketCodeLabels, ticketEmailLabel } from "@/lib/events/live-ticketing";
import { scannerTrustDomain } from "@/lib/events/scanner/verify-credential";

describe("isLiveTicketing", () => {
  it("is live for a production build with the trust domain unset", () => {
    expect(isLiveTicketing({ NODE_ENV: "production" })).toBe(true);
    expect(isLiveTicketing({ NODE_ENV: "production", NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN: "" })).toBe(true);
  });

  it("is not live for hosted staging (production build, DEVELOPMENT trust domain)", () => {
    expect(isLiveTicketing({ NODE_ENV: "production", NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN: "DEVELOPMENT" }))
      .toBe(false);
  });

  it("is not live in development or test, whatever the trust domain", () => {
    expect(isLiveTicketing({ NODE_ENV: "development" })).toBe(false);
    expect(isLiveTicketing({ NODE_ENV: "test" })).toBe(false);
    expect(isLiveTicketing({ NODE_ENV: undefined })).toBe(false);
    expect(isLiveTicketing({ NODE_ENV: "development", NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN: "DEVELOPMENT" }))
      .toBe(false);
  });

  it("is live exactly when a production scanner expects PRODUCTION tickets", () => {
    for (const domain of [undefined, "", "DEVELOPMENT", "development", "PRODUCTION"]) {
      const live = isLiveTicketing({ NODE_ENV: "production", NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN: domain });
      expect(live).toBe(scannerTrustDomain({ nodeEnv: "production", stagingTrustDomain: domain }) === "PRODUCTION");
    }
  });
});

describe("ticketCodeLabels", () => {
  it("labels a DEVELOPMENT ticket as a test ticket, not valid for entry", () => {
    const labels = ticketCodeLabels("DEVELOPMENT", "ACQ-1");
    expect(labels.caption).toBe("Test ticket · development key · not valid for entry");
    expect(labels.ariaLabel).toBe(
      "Test ticket code for ticket ACQ-1. Signed with a development key; not valid for entry.");
  });

  it("never labels a PRODUCTION ticket as a test or void ticket", () => {
    const labels = ticketCodeLabels("PRODUCTION", "ACQ-2");
    expect(labels.caption).toBeNull();
    expect(labels.ariaLabel).toBe("Ticket code for ticket ACQ-2.");
    expect(labels.ariaLabel).not.toMatch(/test|not valid/i);
  });

  it("treats an unknown trust domain as a test ticket", () => {
    for (const domain of ["", "production", "STAGING"]) {
      expect(ticketCodeLabels(domain, "ACQ-3").caption).toMatch(/not valid for entry/);
    }
  });
});

describe("ticketEmailLabel", () => {
  it("is empty only on the live site with PRODUCTION tickets", () => {
    expect(ticketEmailLabel({ live: true, ticketsTrustDomain: "PRODUCTION" })).toBe("");
  });
  it("marks everything else as a test", () => {
    for (const input of [
      { live: true, ticketsTrustDomain: "DEVELOPMENT" },
      { live: true, ticketsTrustDomain: undefined },
      { live: true, ticketsTrustDomain: "production" },
      { live: false, ticketsTrustDomain: "PRODUCTION" },
    ]) expect(ticketEmailLabel(input), JSON.stringify(input)).toBe("[TEST] ");
  });
});
