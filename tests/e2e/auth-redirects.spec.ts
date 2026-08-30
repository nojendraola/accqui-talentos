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
      const url = new URL(location, "http://localhost:3000");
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
  // /admin layout calls redirect("/") for non-admins; sub-routes inherit.
  // The redirect uses Next's redirect() which returns 307.
  for (const path of ["/admin", "/admin/applications", "/admin/settings"]) {
    test(`${path} signed-out → does not expose admin shell`, async ({
      request,
    }) => {
      const response = await unfollowedGet(request, path);
      // Either 307 to / OR 200 with the public homepage content.
      // (Next's redirect() in a server component renders the destination
      // server-side in some configurations.) Both are acceptable —
      // critical is that the admin Navy/Gold chrome is NOT served.
      if (response.status() === 307) {
        const location = response.headers()["location"];
        expect(location).toBeDefined();
        // Must redirect to "/" or to /auth/signin — anywhere except an
        // admin page.
        expect(location).not.toContain("/admin");
      } else {
        expect(response.status()).toBe(200);
        const body = await response.text();
        // Admin layout markers should not appear.
        expect(body).not.toContain("Accqui TalentOS</span>");
        expect(body).not.toContain("admin-skip");
      }
    });
  }
});
