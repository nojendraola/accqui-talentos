// England-only jurisdiction resolution.
//
// The rule under test is FAIL CLOSED: anything we cannot positively place in
// England must not become an England-enabled property.

import { describe, expect, it } from "vitest";
import {
  isSupportedJurisdiction,
  jurisdictionMessage,
  parseProviderCountry,
  resolveJurisdiction,
} from "@/lib/property/jurisdiction";

const gb = (country: string | null) => ({
  countryCode: "GB",
  providerCountry: country,
});

describe("parseProviderCountry", () => {
  it("recognises the four UK nations, case and spacing insensitively", () => {
    expect(parseProviderCountry("England")).toBe("ENGLAND");
    expect(parseProviderCountry("  england ")).toBe("ENGLAND");
    expect(parseProviderCountry("SCOTLAND")).toBe("SCOTLAND");
    expect(parseProviderCountry("Wales")).toBe("WALES");
    expect(parseProviderCountry("Cymru")).toBe("WALES");
    expect(parseProviderCountry("Northern Ireland")).toBe("NORTHERN_IRELAND");
    expect(parseProviderCountry("northern-ireland")).toBe("NORTHERN_IRELAND");
  });

  it("returns null for absent or unrecognised values", () => {
    expect(parseProviderCountry(null)).toBeNull();
    expect(parseProviderCountry(undefined)).toBeNull();
    expect(parseProviderCountry("")).toBeNull();
    expect(parseProviderCountry("Isle of Man")).toBeNull();
    expect(parseProviderCountry("United Kingdom")).toBeNull();
  });
});

describe("resolveJurisdiction", () => {
  it("supports England", () => {
    const out = resolveJurisdiction(gb("England"));
    expect(out.kind).toBe("SUPPORTED_ENGLAND");
    if (out.kind === "SUPPORTED_ENGLAND") {
      expect(out.jurisdiction).toBe("ENGLAND");
    }
  });

  it.each([
    ["Scotland", "SCOTLAND"],
    ["Wales", "WALES"],
    ["Northern Ireland", "NORTHERN_IRELAND"],
  ])("refuses %s as an unsupported jurisdiction", (country, expected) => {
    const out = resolveJurisdiction(gb(country));
    expect(out.kind).toBe("UNSUPPORTED_JURISDICTION");
    if (out.kind === "UNSUPPORTED_JURISDICTION") {
      expect(out.jurisdiction).toBe(expected);
    }
  });

  it("FAILS CLOSED when the provider returns no country", () => {
    // The critical case: absent metadata must not default to England.
    expect(resolveJurisdiction(gb(null)).kind).toBe("JURISDICTION_UNRESOLVED");
    expect(resolveJurisdiction(gb("")).kind).toBe("JURISDICTION_UNRESOLVED");
  });

  it("FAILS CLOSED on an unrecognised country string", () => {
    expect(resolveJurisdiction(gb("Isle of Man")).kind).toBe(
      "JURISDICTION_UNRESOLVED",
    );
  });

  it("refuses a non-GB country code", () => {
    const out = resolveJurisdiction({
      countryCode: "IE",
      providerCountry: "Ireland",
    });
    expect(out.kind).toBe("JURISDICTION_UNRESOLVED");
  });

  it("never infers England from an address line", () => {
    // "Scotland Road" is in Liverpool. Nothing in the resolver reads street text,
    // and this test pins that: only the provider's nation field is consulted.
    const out = resolveJurisdiction(gb(null));
    expect(out.kind).toBe("JURISDICTION_UNRESOLVED");
  });
});

describe("isSupportedJurisdiction", () => {
  it("accepts only ENGLAND in Phase 1", () => {
    expect(isSupportedJurisdiction("ENGLAND")).toBe(true);
    expect(isSupportedJurisdiction("SCOTLAND")).toBe(false);
    expect(isSupportedJurisdiction("WALES")).toBe(false);
    expect(isSupportedJurisdiction("NORTHERN_IRELAND")).toBe(false);
    expect(isSupportedJurisdiction("")).toBe(false);
  });
});

describe("jurisdictionMessage", () => {
  it("is empty for a supported property", () => {
    expect(jurisdictionMessage(resolveJurisdiction(gb("England")))).toBe("");
  });

  it("names the jurisdiction it found", () => {
    const msg = jurisdictionMessage(resolveJurisdiction(gb("Scotland")));
    expect(msg).toContain("England");
    expect(msg).toContain("Scotland");
  });

  it("stays calm when jurisdiction is unresolved", () => {
    const msg = jurisdictionMessage(resolveJurisdiction(gb(null)));
    expect(msg).toContain("England");
  });

  it("avoids the banned trust lexicon", () => {
    // scripts/banned-lexicon.sh does not scan src/lib/property today, but these
    // strings are destined for renter-facing UI, so hold them to the same bar.
    const banned = /\b(verified|guarantee[ds]?|certified|sealed|tamper.?proof)\b/i;
    for (const country of ["England", "Scotland", "Wales", null]) {
      expect(jurisdictionMessage(resolveJurisdiction(gb(country)))).not.toMatch(banned);
    }
  });
});
