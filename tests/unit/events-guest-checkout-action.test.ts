import { beforeEach, describe, expect, it, vi } from "vitest";

class Redirected extends Error {
  constructor(readonly url: string) { super(`redirect:${url}`); }
}

const reserveGuestTickets = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Redirected(url); },
}));
vi.mock("@/lib/events/guest-checkout", () => ({
  guestCheckoutEnabled: () => true,
  reserveGuestTickets,
}));
vi.mock("@/lib/events/reservations", () => ({
  ReservationRefused: class ReservationRefused extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
}));

function validForm(): FormData {
  const form = new FormData();
  form.set("eventId", "261715fd-dcdb-4808-a8b9-ef9aa9842c35");
  form.set("fullName", "Test Customer");
  form.set("email", "customer@example.com");
  form.set("mobile", "+447700900123");
  form.set("quantity", "1");
  form.set("pricingVersion", "2");
  form.set("idempotencyKey", "test-idempotency-key");
  return form;
}

describe("guest event checkout action", () => {
  beforeEach(() => reserveGuestTickets.mockReset());

  it("continues to payment after a successful reservation", async () => {
    reserveGuestTickets.mockResolvedValue({ id: "order-123" });
    const { guestReserveAction } = await import("@/app/events/[eventId]/checkout/actions");

    await expect(guestReserveAction(validForm())).rejects.toMatchObject({
      url: "/events/261715fd-dcdb-4808-a8b9-ef9aa9842c35/pay?order=order-123",
    });
    expect(reserveGuestTickets).toHaveBeenCalledOnce();
  });
});
