// How the website decides who is at the door.
//
// The service is the boundary — it resolves the session and reads the per-event
// grant on every request. This pins the WEBSITE half: which credential gets
// sent, and that there is no way to slide from one to the other.
//
// The danger this exists for: a machine configured for individual sign-in
// quietly falling back to a shared development reference when nobody is signed
// in. That would attribute a real door action to a configured string, and the
// audit trail would name nobody.

import { afterEach, describe, expect, it } from "vitest";

describe("door staff identity mode", () => {
  const ORIGINAL = { ...process.env };

  afterEach(() => {
    for (const key of ["NODE_ENV", "EVENTS_PREVIEW_ENABLED", "EVENTS_API_BASE_URL",
      "EVENTS_EVENT_STAFF_AUTH", "EVENTS_DEV_EVENT_STAFF_REF"]) {
      if (ORIGINAL[key] === undefined) delete (process.env as Record<string, unknown>)[key];
      else (process.env as Record<string, unknown>)[key] = ORIGINAL[key];
    }
  });

  async function mode(env: Record<string, string | undefined>) {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete (process.env as Record<string, unknown>)[key];
      else (process.env as Record<string, unknown>)[key] = value;
    }
    const scanning = await import("@/lib/events/scanning/server");
    return scanning.scanningMode();
  }

  const BASE = {
    NODE_ENV: "development",
    EVENTS_PREVIEW_ENABLED: "true",
    EVENTS_API_BASE_URL: "http://127.0.0.1:8100",
    EVENTS_DEV_EVENT_STAFF_REF: "dev:event-manager",
  };

  it("forwards the signed-in person's session when asked to", async () => {
    expect(await mode({ ...BASE, EVENTS_EVENT_STAFF_AUTH: "session" })).toBe("session");
  });

  it("needs no configured reference for the session path", async () => {
    expect(await mode({
      ...BASE, EVENTS_EVENT_STAFF_AUTH: "session", EVENTS_DEV_EVENT_STAFF_REF: undefined,
    })).toBe("session");
  });

  it("uses the development reference only when that is named", async () => {
    expect(await mode({ ...BASE, EVENTS_EVENT_STAFF_AUTH: "development" })).toBe("development");
  });

  it("refuses the development mode with no reference, rather than falling back", async () => {
    expect(await mode({
      ...BASE, EVENTS_EVENT_STAFF_AUTH: "development", EVENTS_DEV_EVENT_STAFF_REF: undefined,
    })).toBe("off");
  });

  it("is off unless a mode is named exactly", async () => {
    // A typo switches scanning off rather than picking something.
    for (const value of [undefined, "", "true", "TRUE", "1", "Session", "session ",
      "development ", "both"]) {
      expect(await mode({ ...BASE, EVENTS_EVENT_STAFF_AUTH: value }), JSON.stringify(value))
        .toBe("off");
    }
  });

  it("is off in production whatever else is set", async () => {
    for (const named of ["session", "development"]) {
      expect(await mode({ ...BASE, NODE_ENV: "production", EVENTS_EVENT_STAFF_AUTH: named }))
        .toBe("off");
    }
  });

  it("is off without the Events preview flag or a service", async () => {
    expect(await mode({
      ...BASE, EVENTS_PREVIEW_ENABLED: undefined, EVENTS_EVENT_STAFF_AUTH: "session" })).toBe("off");
    expect(await mode({
      ...BASE, EVENTS_API_BASE_URL: undefined, EVENTS_EVENT_STAFF_AUTH: "session" })).toBe("off");
  });

  it("keeps the door mode independent of the administration mode", async () => {
    // Two surfaces, two flags. Configuring administration for individual
    // sign-in must not switch the door on, or vice versa.
    const scanning = await mode({
      ...BASE, EVENTS_EVENT_STAFF_AUTH: undefined,
      EVENTS_STAFF_ADMIN: "session", EVENTS_DEV_STAFF_API_TOKEN: "t".repeat(40),
    } as Record<string, string | undefined>);
    expect(scanning).toBe("off");

    const administration = await import("@/lib/events/administration/server");
    expect(administration.administrationMode()).toBe("session");
  });
});
