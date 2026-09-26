// Reply-To is per-template, with one default.
//
// The from address is a send-only subdomain (hello@mail.accqui.com), so every
// message needs a Reply-To pointing at a mailbox somebody reads. Which mailbox
// is the TEMPLATE's business: its own copy tells the reader where to write, and
// a reply that lands somewhere else is a question nobody answers.
//
// `events-tickets` says "email support@accqui.com" for a booking, refund or
// cancellation, and `offer-vouchers` says the same for a voucher question, so
// both override. Everything else takes hello@accqui.com.
// Both directions are asserted here, because an override that silently applied
// to all 22 templates would be the more dangerous bug.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendMock, insertMock } = vi.hoisted(() => ({
  sendMock: vi.fn(),
  insertMock: vi.fn(),
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: () => ({ from: () => ({ insert: insertMock }) }),
}));

// The loader is stubbed so this test is about the ENVELOPE, not the body.
vi.mock("@/lib/email/template-loader", () => ({
  renderWithOverrides: async () => ({
    subject: "Subject",
    text: "Body",
    html: "<p>Body</p>",
  }),
}));

import { sendTemplateWithResult } from "@/lib/email/resend";
import { EMAIL_TEMPLATES } from "@/lib/email/templates";

/** The Reply-To actually handed to the provider on the single call. */
function replyToOfSentMessage(): unknown {
  expect(sendMock).toHaveBeenCalledTimes(1);
  return sendMock.mock.calls[0]?.[0]?.replyTo;
}

describe("Reply-To selection", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("RESEND_FROM_EMAIL", "Accqui <hello@mail.accqui.com>");
    sendMock.mockReset().mockResolvedValue({ data: { id: "msg-1" }, error: null });
    insertMock.mockReset().mockResolvedValue({ error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("sends a ticket email replying to support@accqui.com, the address its body names", async () => {
    await sendTemplateWithResult("events-tickets", "customer@example.test", {
      eventTitle: "Leicester Jazz Nights: Opening Set",
      eventWhen: "Fri, 20 Nov 2026 19:00:00 GMT",
      venueName: "The Cookie",
      ticketCount: 1,
      ticketReferences: ["C1AE9-ADE1C"],
      myTicketsUrl: "https://accqui.com/app/events/tickets",
      orderReference: "order-1",
      supportEmail: "support@accqui.com",
    });

    expect(replyToOfSentMessage()).toBe("support@accqui.com");
  });

  it("leaves every other template replying to hello@accqui.com", async () => {
    await sendTemplateWithResult("application-received", "someone@example.test", {
      firstName: "Sam",
    });

    expect(replyToOfSentMessage()).toBe("hello@accqui.com");
  });

  it("overrides only the templates that name support, so the default is not quietly moved", () => {
    const overriding = Object.values(EMAIL_TEMPLATES)
      .filter((t) => t.replyTo)
      .map((t) => t.key);

    expect(overriding).toEqual(["events-tickets", "offer-vouchers"]);
  });

  it("only ever names a monitored accqui.com mailbox", () => {
    // The from address is a send-only subdomain. A Reply-To on mail.accqui.com
    // would bounce, and one off the domain entirely would route a customer's
    // refund request out of the company.
    for (const template of Object.values(EMAIL_TEMPLATES)) {
      if (!template.replyTo) continue;
      expect(template.replyTo).toMatch(/^[^@\s]+@accqui\.com$/);
    }
  });
});
