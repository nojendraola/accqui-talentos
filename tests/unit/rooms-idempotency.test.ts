// Room idempotency — the PURE parts of migration 0039's contract.
//
// What is testable without a database: the canonical request fingerprint (the
// whole "same key + same body = replay, same key + different body = conflict"
// contract lives in this hash), the edge validation of the `Idempotency-Key`
// header, and the mapping of the three new domain refusals onto the wire. The
// same-transaction write, the advisory lock and the deny-all RLS are exercised
// by tests/integration/rooms-idempotency.test.ts against a real database.

import { describe, expect, it } from "vitest";
import { canonicalRoomsHash } from "@/lib/property/setup";
import { ApiError, requireIdempotencyKey } from "@/lib/api/v1/route";
import { toApiError } from "@/app/api/v1/properties/[propertyId]/rooms/route";

const PROP = "3f1c9a8e-0b2d-4e6f-9a10-7c5b2d4e6f80";
const room = (over: Partial<{ room_type: string; display_name: string; scope: string; sequence: number }> = {}) => ({
  room_type: "bedroom",
  display_name: "Sam's room",
  scope: "PRIVATE",
  sequence: 0,
  ...over,
});

describe("canonicalRoomsHash", () => {
  it("is a lowercase 64-char sha256 hex digest", () => {
    const h = canonicalRoomsHash(PROP, true, [room()]);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is STABLE — identical inputs hash identically", () => {
    const rows = [room(), room({ display_name: "Bathroom", room_type: "bathroom", scope: "SHARED" })];
    expect(canonicalRoomsHash(PROP, true, rows)).toBe(canonicalRoomsHash(PROP, true, rows));
  });

  it("does NOT change under mere re-serialisation — a fresh but equal object array hashes the same", () => {
    // The teeth: a client that rebuilds the same request (new object identities,
    // same values) must replay, not conflict.
    const first = canonicalRoomsHash(PROP, false, [room({ sequence: 2 }), room({ display_name: "WC", room_type: "wc", scope: "SHARED", sequence: 1 })]);
    const rebuilt = canonicalRoomsHash(PROP, false, [
      { room_type: "bedroom", display_name: "Sam's room", scope: "PRIVATE", sequence: 2 },
      { room_type: "wc", display_name: "WC", scope: "SHARED", sequence: 1 },
    ]);
    expect(rebuilt).toBe(first);
  });

  it("CHANGES when a room's scope changes — the conflict that must be a 409, not a replay", () => {
    const shared = canonicalRoomsHash(PROP, true, [room({ scope: "SHARED" })]);
    const priv = canonicalRoomsHash(PROP, true, [room({ scope: "PRIVATE" })]);
    expect(shared).not.toBe(priv);
  });

  it("CHANGES when a room's name changes", () => {
    const a = canonicalRoomsHash(PROP, true, [room({ display_name: "Sam's room" })]);
    const b = canonicalRoomsHash(PROP, true, [room({ display_name: "Alex's room" })]);
    expect(a).not.toBe(b);
  });

  it("CHANGES when the room type or sequence changes", () => {
    const base = canonicalRoomsHash(PROP, true, [room()]);
    expect(canonicalRoomsHash(PROP, true, [room({ room_type: "study" })])).not.toBe(base);
    expect(canonicalRoomsHash(PROP, true, [room({ sequence: 5 })])).not.toBe(base);
  });

  it("is ORDER-SENSITIVE on the rooms array — the same set reordered is a different request", () => {
    const a = room({ display_name: "A", sequence: 0 });
    const b = room({ display_name: "B", sequence: 1 });
    expect(canonicalRoomsHash(PROP, true, [a, b])).not.toBe(canonicalRoomsHash(PROP, true, [b, a]));
  });

  it("CHANGES with assignPrivateToSelf and with the property id", () => {
    const base = canonicalRoomsHash(PROP, true, [room()]);
    expect(canonicalRoomsHash(PROP, false, [room()])).not.toBe(base);
    expect(canonicalRoomsHash("00000000-0000-4000-8000-000000000000", true, [room()])).not.toBe(base);
  });

  it("treats an absent sequence as 0 — the domain's own default, so it cannot split a replay", () => {
    const withZero = canonicalRoomsHash(PROP, true, [room({ sequence: 0 })]);
    const withAbsent = canonicalRoomsHash(PROP, true, [{ room_type: "bedroom", display_name: "Sam's room", scope: "PRIVATE" }]);
    expect(withAbsent).toBe(withZero);
  });
});

describe("requireIdempotencyKey", () => {
  it("accepts a valid key and returns it verbatim", () => {
    expect(requireIdempotencyKey("abcd1234")).toBe("abcd1234"); // 8 chars, min bound
    expect(requireIdempotencyKey("3f1c9a8e-0b2d-4e6f-9a10-7c5b2d4e6f80")).toBe(
      "3f1c9a8e-0b2d-4e6f-9a10-7c5b2d4e6f80",
    );
    expect(requireIdempotencyKey("A".repeat(128))).toBe("A".repeat(128)); // max bound
  });

  it("rejects null and undefined (Headers.get returns string | null)", () => {
    for (const bad of [null, undefined]) {
      expect(() => requireIdempotencyKey(bad)).toThrow(ApiError);
    }
  });

  it("rejects too-short, too-long, and disallowed-character keys", () => {
    for (const bad of ["short", "a".repeat(129), "has space", "dot.dot.here!", "colon:nope", ""]) {
      expect(() => requireIdempotencyKey(bad)).toThrow(ApiError);
    }
  });

  it("refuses with BAD_REQUEST + details.reason INVALID_IDEMPOTENCY_KEY", () => {
    try {
      requireIdempotencyKey(null);
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      const err = e as ApiError;
      expect(err.code).toBe("BAD_REQUEST");
      expect(err.status).toBe(400);
      expect(err.details).toEqual({ reason: "INVALID_IDEMPOTENCY_KEY" });
    }
  });
});

describe("rooms route toApiError — the three idempotency refusals", () => {
  const refusal = (reason: string, message: string) =>
    ({ ok: false as const, reason, message } as Parameters<typeof toApiError>[0]);

  it("INVALID_IDEMPOTENCY_KEY -> BAD_REQUEST 400 + details.reason", () => {
    const err = toApiError(refusal("INVALID_IDEMPOTENCY_KEY", "Send an Idempotency-Key header."));
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.status).toBe(400);
    expect(err.details).toEqual({ reason: "INVALID_IDEMPOTENCY_KEY" });
  });

  it("IDEMPOTENCY_CONFLICT -> CONFLICT 409 + details.reason", () => {
    const err = toApiError(refusal("IDEMPOTENCY_CONFLICT", "Already sent with different rooms."));
    expect(err.code).toBe("CONFLICT");
    expect(err.status).toBe(409);
    expect(err.details).toEqual({ reason: "IDEMPOTENCY_CONFLICT" });
  });

  it("IDEMPOTENCY_UNAVAILABLE -> UNAVAILABLE 503 with NO details", () => {
    const err = toApiError(refusal("IDEMPOTENCY_UNAVAILABLE", "Couldn't confirm that just now."));
    expect(err.code).toBe("UNAVAILABLE");
    expect(err.status).toBe(503);
    expect(err.details).toBeUndefined();
  });

  it("carries the domain message verbatim and stays within the closed code set", async () => {
    const err = toApiError(refusal("IDEMPOTENCY_CONFLICT", "This request was already sent with different room details. Start a fresh request."));
    const body = (await err.toResponse().json()) as { ok: false; error: { code: string; message: string; details?: unknown } };
    expect(body.error.code).toBe("CONFLICT");
    expect(body.error.message).toBe("This request was already sent with different room details. Start a fresh request.");
    expect(body.error.details).toEqual({ reason: "IDEMPOTENCY_CONFLICT" });
  });
});
