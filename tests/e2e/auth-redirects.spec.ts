// Auth-gated route redirect contracts.
//
// Pins items 5.14, 5.15, 5.16 from the QA matrix — every auth-walled
// page MUST 307 directly to /auth/signin?next=<original-path> when the
// caller has no session. The `next` query param preservation is the
// critical bit: it ensures the user lands back where they intended after
// signing in, eliminating the 2-hop bounce we fixed in Phase 2.
//
// We test the HTTP-level redirect (not the followed page) to assert
// both the status code AND the Location header. Cookies are cleared
// per request so each test starts un-authenticated.

import { test, expect, type APIResponse } from "@playwright/test";

const AUTH_GATED: Array<{ path: string; next: string }> = [
  { path: "/portal", next: "/portal" },
  { path: "/portal/data", next: "/portal/data" },
  { path: "/portal/feedback", next: "/portal/feedback" },
];

async function unfollowedGet(
  request: import("@playwright/test").APIRequestContext,
  path: string,
): Promise<APIResponse> {
  return request.get(path, { maxRedirects: 0 });
}

test.describe("Signed-out access to auth-gated portal routes", () => {
  for (const { path, next } of AUTH_GATED) {
    test(`${path} → 307 → /auth/signin?next=${next}`, async ({
      request,
    }) => {
      const response = await unfollowedGet(request, path);
      expect(response.status()).toBe(307);
      const location = response.headers()["location"];
      expect(location).toBeDefined();
      // Parse the Location URL (Next can emit either absolute or relative).
      // We compare semantically — the literal Location header may contain
      // either `?next=/portal/feedback` or `?next=%2Fportal%2Ffeedback`;
      // both decode to the same query value when read by the receiving
      // page via URLSearchParams.get("next").
      const url = new URL(location, response.url());
      expect(url.origin).toBe(new URL(response.url()).origin);
      expect(url.pathname).toBe("/auth/signin");
      expect(url.searchParams.get("next")).toBe(next);
    });
  }
});

test.describe("Public routes remain public", () => {
  // Sanity: ensure none of the changes accidentally auth-gated a
  // public route. 200 (or 308 trailing-slash normalisation) is fine.
  const PUBLIC = [
    "/",
    "/home",
    "/review",
    "/careers",
    "/join/apply",
    "/auth/signin",
    "/auth/signup",
    "/auth/forgot",
    "/story",
    "/heard",
    "/privacy",
  ];
  for (const path of PUBLIC) {
    test(`${path} responds 200 (no surprise redirect)`, async ({
      request,
    }) => {
      const response = await unfollowedGet(request, path);
      // Accept 200 (the normal case) or 307/308 with a public destination
      // (e.g. trailing-slash redirect to itself).
      const status = response.status();
      expect([200, 307, 308]).toContain(status);
      if (status === 307 || status === 308) {
        const location = response.headers()["location"];
        // Must NOT redirect to an auth page.
        expect(location).not.toContain("/auth/signin");
      }
    });
  }
});

test.describe("Admin route bounces unauthenticated visitors", () => {
  // The layout checks identity before reading the admin profile. Signed-out
  // requests get 401 or sign-in with the guarded path preserved. Streaming
  // redirects can include that /admin path in a Next redirect hint.
  for (const path of ["/admin", "/admin/applications", "/admin/settings"]) {
    test(`${path} signed-out → does not expose admin shell`, async ({
      request,
      page,
    }) => {
      const response = await unfollowedGet(request, path);
      expect([200, 307, 401]).toContain(response.status());
      const body = await response.text();
      // Parse inert HTML so route names in RSC scripts or redirect hints are
      // not mistaken for rendered admin UI or applicant/account data.
      const markup = await page.evaluate((html) => {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const refresh = doc.querySelector('meta[http-equiv="refresh"]')?.getAttribute("content");
        return {
          redirect: refresh?.match(/^\s*\d+(?:\.\d+)?;\s*url=(.+)$/i)?.[1] ?? null,
          adminShell: doc.querySelector('a.admin-skip, a[aria-label="Admin dashboard"], nav[aria-label="Admin"], [data-brand="rewards-workspace"]') !== null,
          adminData: doc.querySelector('#applications-search, form[action="/admin/applications"]') !== null,
          headings: Array.from(doc.querySelectorAll("h1, h2"), (heading) => heading.textContent?.trim()),
        };
      }, body);
      expect(markup.adminShell).toBe(false);
      expect(markup.adminData).toBe(false);
      for (const heading of ["Dashboard", "Total applications", "Recent applications", "Applications", "Settings", "Your account"]) {
        expect(markup.headings).not.toContain(heading);
      }

      let location = markup.redirect;
      if (response.status() === 307) {
        location = response.headers()["location"];
        expect(location).toBeDefined();
      } else if (response.status() === 200) {
        // A successful HTTP response still must contain the streamed sign-in
        // redirect; an arbitrary public page is not proof of the auth guard.
        expect(location).not.toBeNull();
      }
      if (location) {
        const url = new URL(location, response.url());
        expect(url.origin).toBe(new URL(response.url()).origin);
        expect(url.pathname).toBe("/auth/signin");
        expect([...url.searchParams.entries()]).toEqual([["next", path]]);
        expect(url.hash).toBe("");
      }
    });
  }
});
