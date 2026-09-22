// A staff page must not bounce a signed-in person between itself and sign-in.
//
// ── WHAT THIS CAUGHT ────────────────────────────────────────────────────────
// 21 September 2026: the Events service refused a session the browser still
// held. Both staff layouts redirected to a plain sign-in URL; the sign-in page
// saw the cookie, decided the person was signed in, and sent them straight
// back, which refused again, until the browser stopped with too many
// redirects. The sign-in page already has the loop-breaker (`reauth=1`, which
// makes it show the form); My tickets used it, the staff layouts did not.
//
// Covered here: a SERVICE refusal (401) must carry `reauth=1`; a missing local
// session must NOT (there is no cookie to bounce on, and forcing the form would
// hide an ordinary "please sign in"); and an unavailable service is never a
// redirect to sign-in at all.

import { beforeEach, describe, expect, it, vi } from "vitest";

class Redirected extends Error { constructor(readonly url: string) { super(`redirect:${url}`); } }

vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Redirected(url); },
  notFound: () => { throw new Error("notFound"); },
}));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("lucide-react", () => ({ FlaskConical: () => null, ShieldCheck: () => null, ShieldAlert: () => null }));
vi.mock("@/components/ui/Logo", () => ({ Logo: () => null }));
vi.mock("@/app/designs/scanner.css", () => ({}));
vi.mock("@/app/designs/events.css", () => ({}));
vi.mock("@/lib/events/preview-fixtures", () => ({ isEventsSurfaceEnabled: () => true }));
vi.mock("@/lib/events/administration/artwork", () => ({ artworkStoreAvailable: () => true }));

const outcome = { scanning: undefined as unknown, administration: undefined as unknown };

vi.mock("@/lib/events/scanning/server", () => {
  class ScanningServiceError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message); }
  }
  class ScanningSessionRequired extends Error {}
  return {
    ScanningServiceError, ScanningSessionRequired,
    scanningMode: () => "service",
    developmentStaffRef: () => "dev",
    staffCall: async () => { throw outcome.scanning; },
  };
});
vi.mock("@/lib/events/administration/server", () => {
  class AdministrationError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message); }
  }
  class StaffSessionRequired extends Error {}
  return {
    AdministrationError, StaffSessionRequired,
    administrationMode: () => "service",
    developmentActor: () => "dev",
    administrationAccess: async () => { throw outcome.administration; },
  };
});

async function redirectOf(render: () => Promise<unknown>): Promise<string | null> {
  try { await render(); return null; } catch (error) {
    if (error instanceof Redirected) return error.url;
    throw error;
  }
}

describe("staff layouts: a refused session asks for the form, not a round trip", () => {
  beforeEach(() => { outcome.scanning = undefined; outcome.administration = undefined; });

  it("/staff/events: the service refused the session → reauth=1", async () => {
    const scanning = await import("@/lib/events/scanning/server");
    outcome.scanning = new scanning.ScanningServiceError(401, "authentication_required", "Please sign in again.");
    const { default: Layout } = await import("@/app/staff/events/layout");
    const url = await redirectOf(() => Layout({ children: null }));
    expect(url).toBe("/auth/signin?reauth=1&next=%2Fstaff%2Fevents");
  });

  it("/staff/events: no local session at all → plain sign-in", async () => {
    const scanning = await import("@/lib/events/scanning/server");
    outcome.scanning = new scanning.ScanningSessionRequired();
    const { default: Layout } = await import("@/app/staff/events/layout");
    expect(await redirectOf(() => Layout({ children: null }))).toBe("/auth/signin?next=%2Fstaff%2Fevents");
  });

  it("/staff/events: identity unavailable → no redirect to sign-in", async () => {
    const scanning = await import("@/lib/events/scanning/server");
    outcome.scanning = new scanning.ScanningServiceError(503, "identity_unavailable", "Try again shortly.");
    const { default: Layout } = await import("@/app/staff/events/layout");
    expect(await redirectOf(() => Layout({ children: null }))).toBeNull();
  });

  it("/staff/event-administration: the service refused the session → reauth=1", async () => {
    const admin = await import("@/lib/events/administration/server");
    outcome.administration = new admin.AdministrationError(401, "authentication_required", "Please sign in again.");
    const { default: Layout } = await import("@/app/staff/event-administration/layout");
    expect(await redirectOf(() => Layout({ children: null })))
      .toBe("/auth/signin?reauth=1&next=%2Fstaff%2Fevent-administration");
  });

  it("/staff/event-administration: no local session at all → plain sign-in", async () => {
    const admin = await import("@/lib/events/administration/server");
    outcome.administration = new admin.StaffSessionRequired();
    const { default: Layout } = await import("@/app/staff/event-administration/layout");
    expect(await redirectOf(() => Layout({ children: null })))
      .toBe("/auth/signin?next=%2Fstaff%2Fevent-administration");
  });

  it("/staff/event-administration: identity unavailable → no redirect to sign-in", async () => {
    const admin = await import("@/lib/events/administration/server");
    outcome.administration = new admin.AdministrationError(503, "identity_unavailable", "Try again shortly.");
    const { default: Layout } = await import("@/app/staff/event-administration/layout");
    expect(await redirectOf(() => Layout({ children: null }))).toBeNull();
  });
});
