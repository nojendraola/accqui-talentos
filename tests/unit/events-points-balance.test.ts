import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), membership: vi.fn(), cookies: vi.fn() }));
vi.mock("@/lib/rewards/gateway", () => ({ customerAccessToken: mocks.auth, ensureRewardsMembership: mocks.membership, RewardsGatewayError: class extends Error {} }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
import { customerHeaders, reserveTickets, beginPayment, simulatePayment } from "@/lib/events/reservations";
import { guestRef, reserveGuestTickets, beginGuestPayment, beginGuestHostedCheckout } from "@/lib/events/guest-checkout";
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe("archived purchase actions cannot reach credentials or providers", () => {
  it("rejects member and guest operations even with configured enablement", async () => {
    vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_API_BASE_URL", "http://127.0.0.1:8181"); vi.stubEnv("EVENTS_DEV_MEMBER_REF", "dev:archive"); vi.stubEnv("EVENTS_GUEST_CHECKOUT_TOKEN", "synthetic-archive-check-token-00000");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    for (const call of [() => customerHeaders(), () => reserveTickets({ eventId: "a", quantity: 1, requestedPoints: 0, idempotencyKey: "synthetic" }), () => beginPayment("a"), () => simulatePayment("a", "success"), () => reserveGuestTickets({ eventId: "a", quantity: 1, idempotencyKey: "synthetic", fullName: "Synthetic", email: "synthetic@example.test", mobile: "+447000000000" }), () => beginGuestPayment("a"), () => beginGuestHostedCheckout("a")]) {
      await expect(call()).rejects.toMatchObject({ code: "service_unavailable" });
    }
    expect(await guestRef({ create: true })).toBeNull();
    expect(fetch).not.toHaveBeenCalled(); expect(mocks.auth).not.toHaveBeenCalled(); expect(mocks.membership).not.toHaveBeenCalled(); expect(mocks.cookies).not.toHaveBeenCalled();
  });
});
