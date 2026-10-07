import { describe, expect, it } from "vitest";
import { guestCheckoutRefusal, orderState } from "@/lib/events/order-state";

describe("Events financial copy derives only from known order state", () => {
  it("keeps refunds, release and unknown states separate from confirmed payment", () => {
    for (const status of ["REFUNDED", "RELEASED", "FUTURE_STATE"]) {
      const state = orderState({ status, fulfilmentStatus: "ISSUED" });
      expect(state.payable).toBe(false);
      expect(state.title).not.toContain("Payment received");
    }
  });
  it("requires issuance as well as payment to describe tickets as issued", () => {
    expect(orderState({ status: "PAID", fulfilmentStatus: "PENDING" }).title).toContain("not issued yet");
    expect(orderState({ status: "PAID", fulfilmentStatus: "ISSUED" }).title).toContain("are issued");
  });
  it.each(["quantity", "sold_out", "sales_not_open", "sales_closed", "guest_ticket_limit", "guest_session_missing", "service_unavailable", "unknown"])("does not blame contact details for %s", (code) => {
    expect(guestCheckoutRefusal(code)).not.toContain("valid name");
    expect(guestCheckoutRefusal(code)).not.toContain("Nothing has been charged");
  });
});
