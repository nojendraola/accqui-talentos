import { describe, expect, it } from "vitest";
import {
  platformWriteFreezeDecision,
  platformWritesFrozen,
} from "@/lib/platform/write-freeze";

describe("platform write freeze", () => {
  it.each(["GET", "HEAD", "OPTIONS"])("allows safe %s requests", (method) => {
    expect(
      platformWriteFreezeDecision({ enabled: true, method, pathname: "/app" }),
    ).toEqual({ blocked: false });
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "blocks mutating %s requests while enabled",
    (method) => {
      expect(
        platformWriteFreezeDecision({
          enabled: true,
          method,
          pathname: "/api/webhooks/example",
        }),
      ).toEqual({ blocked: true, reason: "PLATFORM_MAINTENANCE" });
    },
  );

  it("does not block mutations before the maintenance window", () => {
    expect(
      platformWriteFreezeDecision({
        enabled: false,
        method: "POST",
        pathname: "/auth/signin",
      }),
    ).toEqual({ blocked: false });
  });

  it("enables the freeze only for an explicit true value", () => {
    expect(platformWritesFrozen({ ACCQUI_PLATFORM_WRITES_FROZEN: " true " })).toBe(true);
    expect(platformWritesFrozen({ ACCQUI_PLATFORM_WRITES_FROZEN: "1" })).toBe(false);
    expect(platformWritesFrozen({})).toBe(false);
  });
});
