// Rendered page regressions with mocked reads only; no identity/provider/database calls.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  event: vi.fn(), list: vi.fn(), guest: vi.fn(), confirmation: vi.fn(), member: vi.fn(), balance: vi.fn(), tickets: vi.fn(), payment: vi.fn(),
  getEvent: vi.fn(), orders: vi.fn(), getOrder: vi.fn(), audit: vi.fn(), references: vi.fn(), access: vi.fn(), staffList: vi.fn(),
  source: "service", preview: false, pathname: "/app/events/tickets",
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); },
  usePathname: () => mocks.pathname,
}));
vi.mock("@/lib/events/catalogue", () => ({ findCatalogueEvent: mocks.event, listCatalogueEvents: mocks.list, catalogueSource: () => mocks.source }));
vi.mock("@/lib/events/guest-checkout", () => ({ findGuestReservation: mocks.guest, findGuestCheckoutConfirmation: mocks.confirmation }));
vi.mock("@/lib/events/reservations", async (original) => ({
  ...await original<typeof import("@/lib/events/reservations")>(),
  findReservation: mocks.member, memberPointsBalance: mocks.balance, beginPayment: mocks.payment, newIdempotencyKey: () => "test-key",
}));
vi.mock("@/lib/events/preview-fixtures", async (original) => ({
  ...await original<typeof import("@/lib/events/preview-fixtures")>(), isPreviewEnabled: () => mocks.preview,
}));
vi.mock("@/lib/events/tickets", () => ({ orderTickets: mocks.tickets }));
vi.mock("@/app/events/[eventId]/pay/GuestPaymentChoices", () => ({ GuestPaymentChoices: () => createElement("div", null, "Payment choices") }));
vi.mock("@/components/events/GuestCheckoutForm", () => ({ GuestCheckoutForm: () => createElement("form", null, "New reservation form") }));
vi.mock("@/lib/events/administration/server", async (original) => ({
  ...await original<typeof import("@/lib/events/administration/server")>(),
  getEvent: mocks.getEvent, listEventOrders: mocks.orders, getOrder: mocks.getOrder, listAudit: mocks.audit, listEvents: mocks.staffList,
  findTicketsByReference: mocks.references, administrationAccess: mocks.access, administrationMode: () => "session",
}));
vi.mock("@/lib/events/administration/artwork", () => ({ artworkStoreAvailable: () => false, artworkUrl: () => null }));
vi.mock("@/app/staff/event-administration/actions", () => ({
  abandonCheckoutAction: vi.fn(), revokeTicketEntryAction: vi.fn(), setAllocationAction: vi.fn(), transitionAction: vi.fn(), updateEventAction: vi.fn(), uploadArtworkAction: vi.fn(),
}));
vi.mock("@/components/events/staff/AdminForm", () => ({ AdminForm: () => createElement("form", null, "Privileged control") }));

import GuestPay from "@/app/events/[eventId]/pay/page";
import GuestCheckout from "@/app/events/[eventId]/checkout/page";
import GuestConfirmation from "@/app/events/[eventId]/confirmation/page";
import MemberConfirmation from "@/app/app/events/[eventId]/confirmation/page";
import MemberPay from "@/app/app/events/[eventId]/pay/page";
import { PaymentPanel } from "@/app/app/events/[eventId]/pay/PaymentPanel";
import { ReservationRefused } from "@/lib/events/reservations";
import PublicDetail from "@/app/events/[eventId]/page";
import PublicList from "@/app/events/page";
import EventOrders from "@/app/staff/event-administration/[eventId]/orders/page";
import ManageEvent from "@/app/staff/event-administration/[eventId]/page";
import StaffList from "@/app/staff/event-administration/page";
import AdminLayout from "@/app/staff/event-administration/layout";
import { AdministrationError, StaffSessionRequired } from "@/lib/events/administration/server";
import { EventsJourneyNav } from "@/components/events/EventsJourneyNav";
import EventsError from "@/app/app/events/error";

const event = {
  id: "event-a", title: "Event A", strapline: "Live music", description: "Test event", venueName: "Venue", venueAddress: "Street", city: "Leeds", venueCity: "Leeds",
  startsAt: "2027-01-01T19:00:00Z", endsAt: "2027-01-01T22:00:00Z", timezone: "Europe/London", status: "PUBLISHED",
  venue: { name: "Venue", address: "Street", city: "Leeds" }, salesOpenAt: null, salesCloseAt: null,
  artwork: ["#000", "#fff"], entryConditions: [], allocation: 20, allocationSold: 0, committed: 0, held: 0, remaining: 20,
  regularPence: 1200, minimumPence: 1000, pricingVersion: 1, version: 1,
};
const order = {
  id: "order-a", eventId: "event-a", status: "RESERVED", fulfilmentStatus: "PENDING", quantity: 2,
  payablePence: 2200, regularPence: 1200, discountPence: 200, pointsApplied: 400,
  reservationExpiresAt: "2027-01-01T18:00:00Z", lines: [{ ordinal: 1, payablePence: 1100, discountPence: 100, pointsApplied: 200 }, { ordinal: 2, payablePence: 1100, discountPence: 100, pointsApplied: 200 }],
  event: { ...event, status: "SALES_CLOSED" },
};
const props = (query = { order: "order-a" }) => ({ params: Promise.resolve({ eventId: "event-a" }), searchParams: Promise.resolve(query) });
const html = renderToStaticMarkup;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.source = "service"; mocks.preview = false; mocks.pathname = "/app/events/tickets";
  mocks.event.mockResolvedValue(event); mocks.list.mockResolvedValue([]); mocks.guest.mockResolvedValue(order);
  mocks.confirmation.mockResolvedValue(order); mocks.member.mockResolvedValue(order); mocks.balance.mockResolvedValue({ mode: "sample", available: 2470 });
  mocks.tickets.mockResolvedValue({ tickets: [] }); mocks.getEvent.mockResolvedValue(event); mocks.orders.mockResolvedValue([]);
  mocks.getOrder.mockResolvedValue({ order, tickets: [] }); mocks.audit.mockResolvedValue([]); mocks.references.mockResolvedValue([]);
});

describe("Events owned-order continuity and state", () => {
  it("guest payment survives catalogue removal and outage with the frozen total and an order-bound back link", async () => {
    mocks.event.mockRejectedValue(new Error("offline"));
    const output = html(await GuestPay(props()));
    expect(output).toContain("Pay £22.00");
    expect(output).toContain("checkout?order=order-a");
    expect(output).not.toContain("checkout?q=");
  });
  it("Back to details reviews the same frozen reservation without a new form or catalogue read", async () => {
    const output = html(await GuestCheckout(props()));
    expect(output).toContain("£22.00"); expect(output).toContain("Resume payment");
    expect(output).not.toContain("New reservation form"); expect(mocks.event).not.toHaveBeenCalled();
  });
  it("refuses an order for another event before rendering payment or review", async () => {
    mocks.guest.mockResolvedValue({ ...order, eventId: "event-b" });
    await expect(GuestPay(props())).rejects.toThrow("NOT_FOUND");
    await expect(GuestCheckout(props())).rejects.toThrow("NOT_FOUND");
  });
  it.each([
    ["PAID", "PENDING", "Your tickets are not issued yet"],
    ["PAID", "ISSUED", "Your tickets are issued"],
    ["REFUNDED", "ISSUED", "Order refunded"],
    ["RELEASED", "PENDING", "Reservation released"],
    ["PENDING_PAYMENT", "PENDING", "still being confirmed"],
    ["UNKNOWN", "PENDING", "Order status unavailable"],
  ])("guest confirmation describes %s / %s without claiming delivery", async (status, fulfilmentStatus, copy) => {
    mocks.guest.mockResolvedValue({ ...order, status, fulfilmentStatus });
    const output = html(await GuestConfirmation(props()));
    expect(output).toContain(copy); expect(output).toContain("Email delivery is not confirmed");
    expect(output).not.toContain("You’re going"); expect(output).not.toContain("on their way");
  });
  it("does not offer another guest payment for a released order", async () => {
    mocks.guest.mockResolvedValue({ ...order, status: "RELEASED" });
    const output = html(await GuestPay(props()));
    expect(output).toContain("Reservation released"); expect(output).not.toContain("Payment choices");
    expect(output).toContain("confirmation?order=order-a");
  });
  it("requires a real member order in service mode even with the sample preview enabled", async () => {
    mocks.preview = true;
    await expect(MemberConfirmation({ params: props().params, searchParams: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
  });
  it("allows the sample confirmation only with fixtures and explicit preview", async () => {
    mocks.source = "fixtures"; mocks.preview = true;
    expect(html(await MemberConfirmation({ params: props().params, searchParams: Promise.resolve({}) }))).toContain("Sample order confirmed");
  });
  it.each(["PAID", "REFUNDED", "RELEASED"])("member %s confirmation uses frozen amounts and truthful status", async (status) => {
    mocks.member.mockResolvedValue({ ...order, status });
    mocks.event.mockResolvedValue({ ...event, regularPence: 9900 });
    const output = html(await MemberConfirmation(props()));
    expect(output).toContain("£22.00"); expect(output).not.toContain("£99.00");
    expect(output).not.toContain("You’re going"); expect(output).not.toContain("local file");
    expect(output).toContain("Email delivery is not confirmed"); expect(mocks.balance).not.toHaveBeenCalled();
    if (status === "PAID") expect(output).toContain("<span>Paid</span>");
    if (status === "REFUNDED") expect(output).toContain("Order refunded");
    if (status === "RELEASED") expect(output).toContain("Reservation released");
  });
  it.each([undefined, { tickets: [] }])("does not turn an unavailable issued-ticket read into zero tickets issued", async (ticketRead) => {
    mocks.member.mockResolvedValue({ ...order, status: "PAID", fulfilmentStatus: "ISSUED" });
    mocks.tickets.mockResolvedValue(ticketRead);
    const output = html(await MemberConfirmation(props()));
    expect(output).toContain("Payment received. Your tickets are issued");
    expect(output).toContain("ticket details could not be loaded");
    expect(output).not.toContain("0 tickets were"); expect(output).not.toContain("0 test tickets were");
  });
  it("does not read tickets for a refunded order with an old issued fulfilment state", async () => {
    mocks.member.mockResolvedValue({ ...order, status: "REFUNDED", fulfilmentStatus: "ISSUED" });
    expect(html(await MemberConfirmation(props()))).toContain("Order refunded");
    expect(mocks.tickets).not.toHaveBeenCalled();
  });
  it("preserves member payment initiation across catalogue outage and makes no financial claim on refusal", async () => {
    mocks.event.mockRejectedValue(new Error("offline"));
    mocks.payment.mockRejectedValue(new ReservationRefused("payment_failed", "Payment unavailable"));
    const output = html(await MemberPay(props()));
    expect(mocks.payment).toHaveBeenCalledWith("order-a");
    expect(output).toContain("£22.00"); expect(output).toContain("Check this order before");
    expect(output).not.toContain("nothing has been charged"); expect(output).not.toContain("tickets are still reserved");
  });
  it("a missing payment form does not imply that an earlier charge failed", () => {
    const output = html(createElement(PaymentPanel, { provider: "stripe", clientSecret: null, publishableKey: null, amountLabel: "£22.00", returnPath: "/app/events/event-a/confirmation?order=order-a" }));
    expect(output).toContain("does not confirm whether a previous payment succeeded");
    expect(output).not.toContain("nothing has been charged");
  });
});

describe("Events sale presentation and navigation", () => {
  it("labels a future sold-out event accurately and routes My tickets to ticket history", async () => {
    mocks.event.mockResolvedValue({ ...event, allocationSold: 20 });
    const output = html(await PublicDetail({ params: props().params }));
    expect(output).toContain("Sold out"); expect(output).not.toContain("This event has finished");
    expect(output).toContain("next=%2Fapp%2Fevents%2Ftickets");
    expect(html(await PublicList())).toContain("next=%2Fapp%2Fevents%2Ftickets");
  });
  it("marks ticket history as current and updates when returning to Events", () => {
    const ticketHtml = html(createElement(EventsJourneyNav));
    expect(ticketHtml).toMatch(/aria-current="page"[^>]*href="\/app\/events\/tickets"/);
    mocks.pathname = "/app/events/event-a";
    expect(html(createElement(EventsJourneyNav))).toMatch(/aria-current="page"[^>]*href="\/app\/events"/);
  });
  it("error fallback makes no unsupported financial claim", () => {
    const output = html(createElement(EventsError, { error: new Error("private-provider-message"), reset: vi.fn() }));
    expect(output).toContain("check the existing order"); expect(output).not.toContain("nothing has been charged");
    expect(output).not.toContain("private-provider-message");
  });
});

describe("Events administration read and scope states", () => {
  it("does not call an orders outage empty or a selected-order outage missing", async () => {
    mocks.orders.mockRejectedValue(new AdministrationError(503, "unavailable", "private failure"));
    mocks.getOrder.mockRejectedValue(new AdministrationError(503, "unavailable", "private failure"));
    const output = html(await EventOrders(props()));
    expect(output).toContain("Orders could not be loaded"); expect(output).toContain("Order could not be loaded");
    expect(output).not.toContain("Nobody has booked yet"); expect(output).not.toContain("could not be found");
  });
  it("retains denied and missing read states", async () => {
    mocks.orders.mockRejectedValue(new AdministrationError(403, "denied", "denied"));
    mocks.getOrder.mockRejectedValue(new AdministrationError(404, "missing", "missing"));
    const output = html(await EventOrders(props()));
    expect(output).toContain("do not have access to read Orders"); expect(output).toContain("Order could not be found");
  });
  it("describes a session lost during orders/history reads as sign-in required", async () => {
    mocks.orders.mockRejectedValue(new StaffSessionRequired()); mocks.audit.mockRejectedValue(new StaffSessionRequired());
    expect(html(await EventOrders(props()))).toContain("Sign in again to read Orders");
    expect(html(await ManageEvent({ params: props().params, searchParams: Promise.resolve({}) }))).toContain("Sign in again to read Event history");
  });
  it("keeps an unavailable history distinct from a successfully empty history", async () => {
    mocks.audit.mockRejectedValue(new Error("offline"));
    expect(html(await ManageEvent({ params: props().params, searchParams: Promise.resolve({}) }))).toContain("Event history could not be loaded");
    mocks.audit.mockResolvedValue([]);
    expect(html(await ManageEvent({ params: props().params, searchParams: Promise.resolve({}) }))).toContain("Nothing recorded yet");
  });
  it("routes a programme-wide order match to its own event without showing mutation controls under another event", async () => {
    mocks.getOrder.mockResolvedValue({ order: { ...order, eventId: "event-b" }, tickets: [] });
    const output = html(await EventOrders(props()));
    expect(output).toContain("event-b/orders?order=order-a");
    expect(output).not.toContain("Privileged control"); expect(output).not.toContain("Per-ticket amounts");
  });
  it("reference results open the actual ticket event", async () => {
    mocks.references.mockResolvedValue([{ id: "ticket", reference: "ABCDE-12345", orderId: "order-b", eventId: "event-b", status: "ACTIVE", ordinal: 1, ofCount: 1, issuedAt: null, validForEntry: false, label: "Test ticket" }]);
    const output = html(await EventOrders({ params: props().params, searchParams: Promise.resolve({ reference: "ABCDE-12345" }) }));
    expect(output).toContain("event-b/orders?order=order-b");
  });
  it("authority outage keeps branded exits and retry without rendering privileged children", async () => {
    mocks.access.mockRejectedValue(new AdministrationError(503, "unavailable", "Authority unavailable"));
    const output = html(await AdminLayout({ children: createElement("div", null, "Privileged child") }));
    expect(output).toContain("Accqui Events"); expect(output).toContain("Back to events"); expect(output).toContain("Try again");
    expect(output).not.toContain("Privileged child");
  });
  it("staff sale labels and totals respect future opening windows", async () => {
    const future = { ...event, salesOpenAt: "2999-01-01T00:00:00Z" };
    mocks.staffList.mockResolvedValue([future]); mocks.getEvent.mockResolvedValue(future);
    const output = html(await StaffList());
    expect(output).toContain("Not on sale yet");
    expect(output).toContain("<span>On sale</span><strong>0</strong>");
    expect(html(await ManageEvent({ params: props().params, searchParams: Promise.resolve({}) }))).toContain("Ticket sales have not opened yet");
  });
});
