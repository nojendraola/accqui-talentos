/** Payment, issuance and delivery are separate facts. No read implies a send. */
export function orderState(order: { status: string; fulfilmentStatus?: string }) {
  switch (order.status) {
    case "PAID":
      return order.fulfilmentStatus === "ISSUED"
        ? { title: "Payment received. Your tickets are issued.", message: "Check your tickets and their entry status before attending.", amountLabel: "Paid", payable: false }
        : { title: "Payment received. Your tickets are not issued yet.", message: "Preparing your tickets. Refresh in a moment; do not pay again.", amountLabel: "Paid", payable: false };
    case "REFUNDED":
      return { title: "Order refunded", message: "This order is recorded as refunded. A refund does not confirm ticket validity or email delivery. Contact support about your booking.", amountLabel: "Original payment", payable: false };
    case "RELEASED":
      return { title: "Reservation released", message: "This reservation no longer holds tickets. Check any previous payment with support before starting another booking.", amountLabel: "Original order total", payable: false };
    case "PENDING_PAYMENT":
      return { title: "Your payment is still being confirmed.", message: "A payment attempt is open. Refresh this order to check its outcome; do not start another payment.", amountLabel: "Order total", payable: true };
    case "RESERVED":
      return { title: "Tickets reserved", message: "Continue the existing checkout to pay for this reservation. Its accepted quantity and price are unchanged.", amountLabel: "To pay", payable: true };
    default:
      return { title: "Order status unavailable", message: "We cannot confirm the payment or ticket state. Check this order with support before trying to pay again.", amountLabel: "Order total", payable: false };
  }
}

export const UNCONFIRMED_TICKET_DELIVERY = "Email delivery is not confirmed by this page. Issued tickets and email delivery are separate; contact support if your ticket email is missing.";

export function guestCheckoutRefusal(code: string): string {
  const messages: Record<string, string> = {
    details: "Please enter a valid name, email and mobile number. UK mobile numbers can start 07 or +44.",
    quantity: "Choose a whole number of tickets between 1 and 10 for guest checkout, within the available allocation.",
    pricing_changed: "The ticket price changed while you were booking. Review the updated total before continuing.",
    sold_out: "There are not enough tickets left for this quantity. Review the available allocation.",
    sales_not_open: "Ticket sales have not opened yet.",
    sales_closed: "Ticket sales have closed. Existing orders can still be checked using their payment or confirmation link.",
    event_not_on_sale: "This event is not available for new bookings.",
    guest_ticket_limit: "Your guest checkout already holds tickets. Resume the existing order using its payment link or contact support.",
    guest_session_missing: "We cannot find your guest checkout session. Use the same browser as your existing order or contact support before booking again.",
    unavailable: "Checkout is temporarily unavailable. If you already submitted this booking, check the existing order before trying again.",
    service_unavailable: "Checkout is temporarily unavailable. If you already submitted this booking, check the existing order before trying again.",
  };
  return messages[code] ?? "Checkout could not be completed. Check any existing order before trying again, or contact support.";
}
