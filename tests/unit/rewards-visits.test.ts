import { describe, expect, it } from "vitest";
import { isVisitCheckInEnabled } from "@/lib/rewards/gateway";
import { visitCheckInError, visitCheckInInput } from "@/lib/rewards/visits";

const idempotencyKey = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";

describe("visit check-in contract", () => {
  it("normalises the human-readable server code", () => {
    expect(visitCheckInInput.parse({ code: " a7qk-3mtx 9brp ", idempotencyKey })).toEqual({
      code: "A7QK3MTX9BRP",
      idempotencyKey,
    });
  });

  it.each(["", "A7QK-3MTX", "A7QK-3MTX-9BRI", "A7QK-3MTX-9BR0", "A7QK-3MTX-9BRP-EXTRA"])(
    "rejects a malformed or ambiguous code (%s)",
    (code) => expect(visitCheckInInput.safeParse({ code, idempotencyKey }).success).toBe(false),
  );

  it("rejects caller-selected ownership or reward fields", () => {
    expect(visitCheckInInput.safeParse({ code: "A7QK-3MTX-9BRP", idempotencyKey, memberId: "other", points: 999999 }).success).toBe(false);
  });

  it("requires a UUID idempotency key", () => {
    expect(visitCheckInInput.safeParse({ code: "A7QK-3MTX-9BRP", idempotencyKey: "retry-me" }).success).toBe(false);
  });

  it("enables only for the exact server-side true value", () => {
    expect(isVisitCheckInEnabled({ REWARDS_VISIT_CHECKIN_ENABLED: "true" })).toBe(true);
    expect(isVisitCheckInEnabled({ REWARDS_VISIT_CHECKIN_ENABLED: "TRUE" })).toBe(false);
    expect(isVisitCheckInEnabled({ REWARDS_VISIT_CHECKIN_ENABLED: "1" })).toBe(false);
    expect(isVisitCheckInEnabled({})).toBe(false);
  });

  it.each([
    [401, "unauthenticated"], [403, "denied"], [404, "not_found"], [410, "expired"],
    [409, "conflict"], [429, "rate_limited"], [422, "invalid"], [503, "unavailable"],
  ] as const)("maps status %s to a safe %s result", (status, code) => {
    const result = visitCheckInError(status);
    expect(result).toMatchObject({ ok: false, code });
    expect(JSON.stringify(result)).not.toContain("points added");
  });
});
