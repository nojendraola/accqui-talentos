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
  supabaseAdmin: () => ({
    from: () => ({ insert: insertMock }),
  }),
}));

vi.mock("@/lib/email/template-loader", () => ({
  renderWithOverrides: async () => ({
    subject: "Welcome",
    text: "Welcome",
    html: "<p>Welcome</p>",
  }),
}));

import { sendWaitlistWelcome } from "@/lib/email/resend";

describe("waitlist welcome provider idempotency", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    sendMock.mockReset().mockResolvedValue({
      data: { id: "resend-message-1" },
      error: null,
    });
    insertMock.mockReset().mockResolvedValue({ error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("passes the durable transition key to the Resend SDK", async () => {
    const idempotencyKey =
      "waitlist-welcome-11111111-1111-4111-8111-111111111111";

    await expect(
      sendWaitlistWelcome(
        "ola@example.com",
        {},
        { idempotencyKey },
      ),
    ).resolves.toBe(true);

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: "ola@example.com" }),
      { idempotencyKey },
    );
  });
});
