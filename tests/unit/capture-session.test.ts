// Capture session lifecycle, eligibility and the feature flag.

import { describe, expect, it } from "vitest";
import {
  CAPTURE_ELIGIBLE_INSPECTION_STATUSES,
  decideSessionReuse,
  inspectionAllowsCapture,
  isCaptureEnabled,
  isSessionUsable,
  participantAllowsCapture,
  sessionExpiryFrom,
  sessionMinutesRemaining,
} from "@/lib/property/capture-session";
import { MOVE_IN_CAPTURE_SESSION_TTL_MINUTES } from "@/lib/property/proximity";
import type { InspectionStatus } from "@/lib/property/inspection";

const T0 = new Date("2026-09-01T10:00:00Z");
const MIN = 60_000;

const session = (over: Partial<{ status: "ACTIVE" | "EXPIRED" | "CLOSED"; startedAt: string; expiresAt: string }> = {}) => ({
  status: "ACTIVE" as const,
  startedAt: T0.toISOString(),
  expiresAt: new Date(T0.getTime() + 30 * MIN).toISOString(),
  ...over,
});

describe("session TTL", () => {
  it("uses the documented product default", () => {
    expect(MOVE_IN_CAPTURE_SESSION_TTL_MINUTES).toBe(30);
    expect(sessionExpiryFrom(T0).getTime() - T0.getTime()).toBe(30 * MIN);
  });

  it("is usable inside the window and not after it", () => {
    expect(isSessionUsable(session(), new Date(T0.getTime() + 29 * MIN))).toBe(true);
    expect(isSessionUsable(session(), new Date(T0.getTime() + 31 * MIN))).toBe(false);
  });

  it("is not usable exactly AT expiry", () => {
    expect(isSessionUsable(session(), new Date(T0.getTime() + 30 * MIN))).toBe(false);
  });

  it("EXPIRED and CLOSED sessions are never usable, whatever the clock says", () => {
    const future = new Date(T0.getTime() + 1 * MIN);
    expect(isSessionUsable(session({ status: "EXPIRED" }), future)).toBe(false);
    expect(isSessionUsable(session({ status: "CLOSED" }), future)).toBe(false);
  });

  it("treats an unparseable expiry as unusable — fails closed", () => {
    expect(isSessionUsable(session({ expiresAt: "not-a-date" }), T0)).toBe(false);
  });

  it("reports whole minutes remaining, floored at zero", () => {
    expect(sessionMinutesRemaining(session(), T0)).toBe(30);
    expect(sessionMinutesRemaining(session(), new Date(T0.getTime() + 29.5 * MIN))).toBe(0);
    expect(sessionMinutesRemaining(session(), new Date(T0.getTime() + 99 * MIN))).toBe(0);
  });
});

describe("decideSessionReuse — the retry rule", () => {
  it("creates when none exists", () => {
    expect(decideSessionReuse(null, T0)).toEqual({
      action: "CREATE",
      reason: "NONE_EXISTS",
    });
  });

  it("REUSES a still-valid session rather than minting another", () => {
    // Tapping "check location" repeatedly must not create a pile of sessions.
    expect(decideSessionReuse(session(), new Date(T0.getTime() + 5 * MIN))).toEqual({
      action: "REUSE",
      reason: "STILL_VALID",
    });
  });

  it("creates a fresh one once the old has expired", () => {
    expect(decideSessionReuse(session(), new Date(T0.getTime() + 31 * MIN))).toEqual({
      action: "CREATE",
      reason: "EXPIRED",
    });
  });

  it("creates when the previous session was closed", () => {
    expect(decideSessionReuse(session({ status: "CLOSED" }), T0)).toEqual({
      action: "CREATE",
      reason: "NOT_ACTIVE",
    });
  });

  it("REUSE does not extend — re-checking cannot walk the clock forward", () => {
    // The decision carries no new expiry, and the caller is documented not to
    // write one. Otherwise a user could hold capture authority indefinitely by
    // re-checking every 29 minutes, which is the same as having no TTL.
    const d = decideSessionReuse(session(), new Date(T0.getTime() + 29 * MIN));
    expect(d).toEqual({ action: "REUSE", reason: "STILL_VALID" });
    expect(Object.keys(d)).not.toContain("expiresAt");
  });
});

describe("capture eligibility", () => {
  it("permits capture ONLY while IN_PROGRESS", () => {
    expect([...CAPTURE_ELIGIBLE_INSPECTION_STATUSES]).toEqual(["IN_PROGRESS"]);
    expect(inspectionAllowsCapture("IN_PROGRESS")).toBe(true);
  });

  it("REFUSES every other inspection state", () => {
    for (const s of ["DRAFT", "READY", "REVIEW", "COMPLETED", "CANCELLED"] as InspectionStatus[]) {
      expect(inspectionAllowsCapture(s)).toBe(false);
    }
  });

  it("REFUSES capture into a COMPLETED or CANCELLED inspection", () => {
    // The ones that would corrupt a finished record.
    expect(inspectionAllowsCapture("COMPLETED")).toBe(false);
    expect(inspectionAllowsCapture("CANCELLED")).toBe(false);
  });

  it("permits only ACTIVE participants", () => {
    expect(participantAllowsCapture("ACTIVE")).toBe(true);
    for (const s of ["SUBMITTED", "LEFT", "REVOKED"]) {
      expect(participantAllowsCapture(s)).toBe(false);
    }
  });
});

describe("feature flag", () => {
  it("is OFF unless the value is exactly 'true'", () => {
    expect(isCaptureEnabled({})).toBe(false);
    expect(isCaptureEnabled({ PROPERTY_MOVE_IN_CAPTURE_ENABLED: undefined })).toBe(false);
    expect(isCaptureEnabled({ PROPERTY_MOVE_IN_CAPTURE_ENABLED: "" })).toBe(false);
    expect(isCaptureEnabled({ PROPERTY_MOVE_IN_CAPTURE_ENABLED: "TRUE" })).toBe(false);
    expect(isCaptureEnabled({ PROPERTY_MOVE_IN_CAPTURE_ENABLED: "1" })).toBe(false);
    expect(isCaptureEnabled({ PROPERTY_MOVE_IN_CAPTURE_ENABLED: "yes" })).toBe(false);
  });

  it("is ON for exactly 'true'", () => {
    expect(isCaptureEnabled({ PROPERTY_MOVE_IN_CAPTURE_ENABLED: "true" })).toBe(true);
  });
});
