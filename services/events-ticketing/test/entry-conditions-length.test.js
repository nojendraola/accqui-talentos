// Each entry condition may be up to 1000 characters (owner, 22 Sep 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateEventInput, ValidationError } from "../src/validation.js";

const body = (entryConditions) => ({
  title: "Test Event", description: "A test event.",
  venueName: "The Cookie", venueAddress: "68 High Street", venueCity: "Leicester",
  startsAt: "2026-12-01T19:00:00.000Z", endsAt: "2026-12-01T23:00:00.000Z",
  timezone: "Europe/London", entryConditions,
  regularPence: 1200, minimumPence: 1000, allocation: 100,
});

test("an entry condition of exactly 1000 characters is accepted", () => {
  const v = validateEventInput(body(["x".repeat(1000)]));
  assert.equal(v.entryConditions[0].length, 1000);
});

test("an entry condition of 1001 characters is refused with the field and the limit", () => {
  assert.throws(() => validateEventInput(body(["x".repeat(1001)])), (error) => {
    assert.ok(error instanceof ValidationError);
    assert.deepEqual(error.fields,
      [{ field: "entryConditions[0]", message: "entryConditions[0] must be 1000 characters or fewer" }]);
    return true;
  });
});
