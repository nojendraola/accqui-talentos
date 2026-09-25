// The ticket-delivery route's suppression decision.
//
// Three answers, not two. "Suppressed" and "not suppressed" are facts; "the
// list could not be read" is neither, and treating it as "not suppressed" would
// send to a bounced or complaining address on the very first attempt. This
// route has no eligibility query behind it — the lookup IS the check.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { statusMock, sendMock } = vi.hoisted(() => ({
  statusMock: vi.fn(),
  sendMock: vi.fn(),
}));

vi.mock("@/lib/email/suppression", () => ({ suppressionStatus: statusMock }));
vi.mock("@/lib/email/resend", () => ({ sendTemplateWithResult: sendMock }));

import { POST } from "@/app/api/internal/events-ticket-delivery/route";

const TOKEN = "a-local-internal-token-of-sufficient-length";
const CREDENTIAL = `ACQT1.PRD.prd-0123456789abcdef.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.${"A".repeat(86)}`;

function post(body: unknown) {
  return POST(
    new Request("http://127.0.0.1/api/internal/events-ticket-delivery", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const ORDER = {
  to: "ola@accqui.com",
  orderId: "11111111-1111-4111-8111-111111111111",
  vars: {
    eventTitle: "Leicester Jazz Nights: Opening Set",
    ticketReferences: ["C1AE9-ADE1C"],
    ticketCredentials: [CREDENTIAL],
  },
  idempotencyKey: "events-ticket:11111111-1111-4111-8111-111111111111",
};

describe("ticket delivery and the suppression list", () => {
  beforeEach(() => {
    vi.stubEnv("EVENTS_MAIL_INTERNAL_TOKEN", TOKEN);
    vi.stubEnv("EVENTS_MAIL_ENABLED", "true");
    statusMock.mockReset();
    sendMock.mockReset().mockResolvedValue({ outcome: "sent", providerMessageId: "msg-1" });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("sends NOTHING when the list cannot be read, and stays recoverable", async () => {
    statusMock.mockResolvedValue("unavailable");

    const res = await post(ORDER);

    expect(sendMock).not.toHaveBeenCalled();
    // 503, not 502: a temporary inability to DECIDE, not a failed send. The
    // Events mailer reads any non-OK answer as definitely-not-sent, so the
    // delivery retries with backoff rather than being recorded either way.
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ outcome: "unavailable" });
  });

  it("sends nothing to a suppressed recipient", async () => {
    statusMock.mockResolvedValue("suppressed");

    const res = await post(ORDER);

    expect(sendMock).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ outcome: "suppressed" });
  });

  it("reaches the provider for an eligible recipient, and reports its id", async () => {
    statusMock.mockResolvedValue("not-suppressed");

    const res = await post(ORDER);

    expect(sendMock).toHaveBeenCalledTimes(1);
    const [, , sentVars, sentOptions] = sendMock.mock.calls[0];
    expect(sentVars.ticketCredentials).toBeUndefined();
    expect(sentVars.ticketQrs).toEqual([{ reference: "C1AE9-ADE1C", contentId: "accqui-ticket-1" }]);
    expect(sentOptions.attachments).toHaveLength(1);
    expect(sentOptions.attachments[0]).toMatchObject({
      filename: "accqui-ticket-1.png",
      contentType: "image/png",
      contentId: "accqui-ticket-1",
    });
    expect(Buffer.isBuffer(sentOptions.attachments[0].content)).toBe(true);
    expect(sendMock).toHaveBeenCalledWith(
      "events-tickets",
      "ola@accqui.com",
      expect.objectContaining({ environmentLabel: "[TEST] " }),
      expect.objectContaining({
        entityType: "events_order",
        entityId: ORDER.orderId,
        idempotencyKey: ORDER.idempotencyKey,
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      outcome: "accepted",
      providerMessageId: "msg-1",
    });
  });

  it("checks suppression BEFORE it can possibly send", async () => {
    // Ordering matters: a check made after the provider call would be
    // decoration. If the lookup throws outright the route must fail, not fall
    // through to a send.
    statusMock.mockRejectedValue(new Error("lookup exploded"));

    await expect(post(ORDER)).rejects.toThrow();
    expect(sendMock).not.toHaveBeenCalled();
  });
});
