import { describe, expect, it } from "vitest";
import { normaliseCheckoutMobile, validCheckoutMobile } from "@/lib/events/checkout-details";

describe("guest checkout mobile numbers", () => {
  it.each([
    ["07700 900000", "+447700900000"],
    ["+44 7700 900000", "+447700900000"],
    ["0044 7700 900000", "+447700900000"],
    ["44 7700 900000", "+447700900000"],
    ["+44 (0)7700 900000", "+447700900000"],
    ["+1 202 555 0100", "+12025550100"],
  ])("normalises %s", (input, expected) => {
    expect(normaliseCheckoutMobile(input)).toBe(expected);
    expect(validCheckoutMobile(expected)).toBe(true);
  });

  it.each(["", "07700", "phone", "+000770090000"])("rejects %s", (input) => {
    expect(validCheckoutMobile(normaliseCheckoutMobile(input))).toBe(false);
  });
});
