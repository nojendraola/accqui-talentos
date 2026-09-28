import { describe, expect, it } from "vitest";
import { authDestination } from "@/lib/auth/auth-destination";

describe("authDestination", () => {
  it("explains recognised destinations", () => {
    expect(authDestination("/app/rent")?.label).toBe("Rent Rewards");
    expect(authDestination("/app/events/booking-123")?.label).toBe("My tickets");
    expect(authDestination("/partners/portal")?.label).toBe("Partner portal");
  });

  it("does not invent context for generic destinations", () => {
    expect(authDestination("/portal")).toBeNull();
    expect(authDestination("/privacy")).toBeNull();
  });

  it("does not match similar-looking prefixes", () => {
    expect(authDestination("/app/rental")).toBeNull();
    expect(authDestination("/partners/portal-copy")).toBeNull();
  });
});
