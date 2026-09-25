// The email log and the suppression list, through the REAL application code,
// against local backing data.
//
// What is real here: `supabaseAdmin()`, @supabase/supabase-js, a real HTTP
// round trip, a real PostgreSQL database holding the real definitions from
// migrations 0017 and 0021, and the route itself. The only thing replaced is
// the PROVIDER — nothing may leave this machine.
//
// What is NOT real: the endpoint is a local stub, not PostgREST, and it
// enforces no RLS. Both tables are service-role-only (email_sends has RLS on
// with zero policies) and the service-role client bypasses RLS by design, so
// no policy that would otherwise apply is being skipped. See the plan doc.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

// The provider, and ONLY the provider.
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const STUB = "http://127.0.0.1:8340";
const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "a-local-internal-token-of-sufficient-length";
const TICKET_CREDENTIAL = `ACQT1.PRD.prd-0123456789abcdef.11111111-1111-4111-8111-111111111111.22222222-2222-4222-8222-222222222222.${"A".repeat(86)}`;

const db = new pg.Pool({ host: "127.0.0.1", port: 55433, database: "accqui_email_local" });

/** Turn the simulated store outage on or off. */
async function setStoreAvailable(available: boolean) {
  const res = await fetch(`${STUB}/__control/unavailable`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ on: !available }),
  });
  expect(res.ok).toBe(true);
}

async function post(to: string) {
  const { POST } = await import("@/app/api/internal/events-ticket-delivery/route");
  return POST(
    new Request("http://127.0.0.1/api/internal/events-ticket-delivery", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({
        to,
        orderId: ORDER_ID,
        idempotencyKey: `events-ticket:${ORDER_ID}`,
        vars: {
          eventTitle: "Leicester Jazz Nights: Opening Set",
          eventWhen: "Fri, 20 Nov 2026 19:00:00 GMT",
          venueName: "The Cookie",
          ticketCount: 1,
          ticketReferences: ["C1AE9-ADE1C"],
          ticketCredentials: [TICKET_CREDENTIAL],
          myTicketsUrl: "http://127.0.0.1:3240/app/events/tickets",
          orderReference: ORDER_ID,
          supportEmail: "ola@accqui.com",
        },
      }),
    }),
  );
}

async function sendRows() {
  const { rows } = await db.query("select * from public_email_sends order by created_at");
  return rows;
}

describe("email storage, locally", () => {
  beforeAll(async () => {
    // The real client, pointed at the local stub. Not a production credential:
    // the stub accepts any non-empty key and serves only this machine.
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", STUB);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-stub-service-role-key");
    vi.stubEnv("EVENTS_MAIL_INTERNAL_TOKEN", TOKEN);
    vi.stubEnv("EVENTS_MAIL_ENABLED", "true");
    vi.stubEnv("RESEND_API_KEY", "local-fake-provider-key");
    vi.stubEnv("RESEND_FROM_EMAIL", "Accqui <hello@mail.accqui.com>");
    await setStoreAvailable(true);
  });

  afterAll(async () => {
    await setStoreAvailable(true);
    await db.end();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    await db.query("truncate public_email_sends");
    await db.query("truncate public_email_suppressions");
    sendMock.mockReset().mockResolvedValue({ data: { id: "provider-msg-1" }, error: null });
  });

  afterEach(async () => setStoreAvailable(true));

  it("writes and reads a suppression through the real client", async () => {
    const { isSuppressed, suppressEmail, suppressionStatus } =
      await import("@/lib/email/suppression");

    await expect(suppressionStatus("ola@accqui.com")).resolves.toBe("not-suppressed");

    await suppressEmail("Bounced@Example.test", "hard bounce", "test");
    // Normalised on the way in, so the lookup matches whatever case arrives.
    await expect(suppressionStatus("bounced@example.test")).resolves.toBe("suppressed");
    await expect(isSuppressed("BOUNCED@example.TEST")).resolves.toBe(true);
  });

  it("sends nothing, and logs nothing, when the list cannot be read", async () => {
    await setStoreAvailable(false);

    const res = await post("ola@accqui.com");

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ outcome: "unavailable" });
    expect(sendMock).not.toHaveBeenCalled();

    // Recoverable: nothing is written either way, so the delivery is simply
    // still owed. A row claiming "failed" would be a claim about the provider
    // that nobody made.
    await setStoreAvailable(true);
    expect(await sendRows()).toHaveLength(0);
  });

  it("recovers once the store is readable again", async () => {
    await setStoreAvailable(false);
    expect((await post("ola@accqui.com")).status).toBe(503);

    await setStoreAvailable(true);
    const res = await post("ola@accqui.com");

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ outcome: "accepted" });
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing to a suppressed recipient", async () => {
    const { suppressEmail } = await import("@/lib/email/suppression");
    await suppressEmail("ola@accqui.com", "complaint", "test");

    const res = await post("ola@accqui.com");

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ outcome: "suppressed" });
    expect(sendMock).not.toHaveBeenCalled();
    expect(await sendRows()).toHaveLength(0);
  });

  it("reaches the provider for an eligible recipient and logs the true outcome", async () => {
    const res = await post("ola@accqui.com");

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      outcome: "accepted",
      providerMessageId: "provider-msg-1",
    });

    const rows = await sendRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      template_key: "events-tickets",
      to_email: "ola@accqui.com",
      status: "sent",
      resend_id: "provider-msg-1",
      entity_type: "events_order",
      entity_id: ORDER_ID,
      error: null,
    });
  });

  it("records a provider refusal as failed, not as sent", async () => {
    sendMock.mockResolvedValue({ data: null, error: { message: "provider said no" } });

    const res = await post("ola@accqui.com");

    expect(res.status).toBe(502);
    const rows = await sendRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("failed");
    expect(rows[0].resend_id).toBeNull();
    expect(String(rows[0].error)).toContain("provider said no");
  });

  it("keeps the Reply-To override on the real send path", async () => {
    await post("ola@accqui.com");
    expect(sendMock.mock.calls[0]?.[0]?.replyTo).toBe("ola@accqui.com");
    expect(sendMock.mock.calls[0]?.[0]?.from).toBe("Accqui <hello@mail.accqui.com>");
  });
});
