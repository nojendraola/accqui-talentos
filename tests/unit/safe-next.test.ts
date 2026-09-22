// Open-redirect gate for the auth `?next=` parameter.
//
// These tests exist because five separate hand-rolled versions of this check
// shipped and every one was bypassed. The bar here is deliberately not "the
// function returned /portal" — a helper can return a string that LOOKS
// relative and still sends the browser to another host, which is exactly the
// bug class that survived the previous four rewrites. So every hostile input
// asserts the RESOLVED ORIGIN of the return value, the way redirect(),
// router.push() and new URL(next, origin) will each resolve it for real.

import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/auth/safe-next";

const ORIGIN = "https://accqui.com";

/** Where a browser actually ends up after being handed `value`. */
function resolvedOrigin(value: string): string {
  return new URL(value, ORIGIN).origin;
}

describe("safeNext — hostile input", () => {
  // Each of these must both fall back to /portal AND, independently, resolve
  // back to our own origin. The second assertion is the one with teeth.
  const attacks: Array<[label: string, raw: string]> = [
    ["protocol-relative", "//evil.com"],
    // The bug that motivated the shared helper: the previous version rejected
    // "//" and passed this, because a backslash is a slash to the URL parser.
    ["backslash authority", "/\\evil.com"],
    ["backslash then slash", "/\\/evil.com"],
    ["absolute foreign origin", "https://evil.com"],
    ["scheme injection", "javascript:alert(1)"],
    // Not in the original brief, and the two that a single origin comparison
    // lets through: the origin check PASSES (it is accqui.com) while the
    // pathname is "//evil.com", which the caller re-resolves off-site.
    ["dot-dot climb to authority", "/portal/../..//evil.com"],
    ["same-origin double slash", "https://accqui.com//evil.com"],
    ["backslash host swap", "/\\t//evil.com"],
    // Our host as USERINFO, not as host — the real host is evil.com. This is
    // the direction that bites; see the benign mirror image below.
    ["our host as credentials", "https://accqui.com@evil.com"],
    ["protocol-relative with credentials", "//accqui.com@evil.com"],
    // Would defeat a naive origin.startsWith() or a "does it contain our
    // domain" check.
    ["domain-suffix lookalike", "https://accqui.com.evil.com"],
    ["uppercase scheme", "HTTPS://evil.com"],
  ];

  for (const [label, raw] of attacks) {
    it(`refuses ${label}: ${JSON.stringify(raw)}`, () => {
      const result = safeNext(raw, ORIGIN);
      expect(result).toBe("/portal");
      expect(resolvedOrigin(result)).toBe(ORIGIN);
    });
  }

  it("never returns a value that re-resolves off-origin", () => {
    // The invariant that actually matters, stated once over every attack: the
    // returned string must be a fixed point under the same resolution the
    // caller performs.
    for (const [, raw] of attacks) {
      expect(resolvedOrigin(safeNext(raw, ORIGIN))).toBe(ORIGIN);
    }
  });
});

describe("safeNext — absent and non-string input", () => {
  it("defaults on empty string", () => {
    expect(safeNext("", ORIGIN)).toBe("/portal");
  });

  it("defaults on null", () => {
    expect(safeNext(null, ORIGIN)).toBe("/portal");
  });

  it("defaults on undefined", () => {
    expect(safeNext(undefined, ORIGIN)).toBe("/portal");
  });

  it("defaults on a non-string that slipped past the type", () => {
    // searchParams and server-action arguments are untyped at runtime.
    expect(safeNext(42 as unknown as string, ORIGIN)).toBe("/portal");
    expect(safeNext({} as unknown as string, ORIGIN)).toBe("/portal");
  });
});

describe("safeNext — legitimate values are preserved", () => {
  it("keeps a plain relative path", () => {
    expect(safeNext("/portal", ORIGIN)).toBe("/portal");
    expect(safeNext("/admin/applications", ORIGIN)).toBe("/admin/applications");
  });

  it("preserves search and hash", () => {
    // The regression a pathname-only implementation would ship: every security
    // test above still passes while the user lands on the right page in the
    // wrong state.
    expect(safeNext("/portal?a=b#c", ORIGIN)).toBe("/portal?a=b#c");
    expect(safeNext("/portal?tab=docs", ORIGIN)).toBe("/portal?tab=docs");
    expect(safeNext("/portal#section", ORIGIN)).toBe("/portal#section");
  });

  it("accepts the site root", () => {
    expect(safeNext("/", ORIGIN)).toBe("/");
  });

  it("reduces a same-origin absolute URL to its path", () => {
    expect(safeNext("https://accqui.com/portal?a=b#c", ORIGIN)).toBe(
      "/portal?a=b#c",
    );
  });

  it("resolves interior dot segments without leaving the origin", () => {
    expect(safeNext("/admin/../portal", ORIGIN)).toBe("/portal");
  });

  it("accepts a foreign host in the USERINFO position", () => {
    // The mirror image of the "our host as credentials" attack: here evil.com
    // is userinfo and the actual host is accqui.com, so the browser really
    // does stay on our origin and "/" is the honest answer. Asserted so the
    // helper is not later "hardened" with a substring check on the input,
    // which would break this and still miss accqui.com@evil.com.
    expect(safeNext("https://evil.com@accqui.com", ORIGIN)).toBe("/");
  });
});

describe("safeNext — origin argument handling", () => {
  it("tolerates a trailing slash on the origin", () => {
    // Callers pass NEXT_PUBLIC_SITE_URL, a request origin, or
    // window.location.origin. Comparing against an unnormalised string would
    // fail for EVERY input and quietly send all legitimate redirects to
    // /portal — a break no attack test would catch.
    expect(safeNext("/admin/applications", "https://accqui.com/")).toBe(
      "/admin/applications",
    );
  });

  it("works for a non-canonical deploy origin", () => {
    const preview = "https://deploy-preview-11--accqui.netlify.app";
    expect(safeNext("/portal", preview)).toBe("/portal");
    // accqui.com is a DIFFERENT origin from the preview host, so it is refused
    // there — the gate is same-origin, not a domain allowlist.
    expect(safeNext("https://accqui.com/portal", preview)).toBe("/portal");
  });

  it("works on a localhost origin with a port", () => {
    expect(safeNext("/portal", "http://localhost:3000")).toBe("/portal");
    expect(safeNext("//evil.com", "http://localhost:3000")).toBe("/portal");
  });

  it("defaults when the origin itself is unparseable", () => {
    expect(safeNext("/portal", "not-a-url")).toBe("/portal");
    expect(safeNext("/portal", "")).toBe("/portal");
  });
});

describe("the My tickets return path", () => {
  // The ticket email's link is the reason this matters: a customer arrives
  // signed out, is sent to sign in, and must come back to the page they asked
  // for — and only ever to a page of ours.
  const origin = "https://accqui.com";

  it("carries our own tickets path through unchanged", () => {
    expect(safeNext("/app/events/tickets", origin)).toBe("/app/events/tickets");
  });

  it("refuses anything that would leave our origin", () => {
    for (const hostile of [
      "https://evil.test/app/events/tickets",
      "//evil.test",
      "/\\evil.test",
      "/app/events/../..//evil.test",
      "javascript:alert(1)",
    ]) {
      expect(safeNext(hostile, origin)).toBe("/portal");
    }
  });
});
