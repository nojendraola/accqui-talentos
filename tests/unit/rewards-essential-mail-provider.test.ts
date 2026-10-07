// Transport is injected and mocked throughout. No provider HTTP request is made.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendRewardsEssentialMail } from "@/lib/messaging/rewards-essential-mail-provider";

const KEY = "a".repeat(64);
const environment = { REWARDS_ESSENTIAL_RESEND_API_KEY: "re_mock_fixture_only",
  REWARDS_ESSENTIAL_FROM_EMAIL: "rewards@mail.accqui.com" };
const input = () => ({ to: "fixture@example.test", deliveryKey: KEY,
  rendered: { subject: "[TEST] Accqui Rewards", html: "<p>TEST ONLY</p>", text: "TEST ONLY" } });
const invalid = { outcome: "blocked", code: "provider_configuration_invalid" };
const uncertain = { outcome: "blocked", code: "provider_reconciliation_required" };
function transport() { return vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: "mock-message-id" })); }

describe("Rewards-only one-attempt provider", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network forbidden in mocked tests"))));
  afterEach(() => vi.unstubAllGlobals());

  it("uses only the dedicated key/from, exact endpoint and a stable idempotency header", async () => {
    const send = transport();
    expect(await sendRewardsEssentialMail(input(), environment, send)).toEqual({ outcome: "sent", providerMessageId: "mock-message-id" });
    expect(send).toHaveBeenCalledOnce();
    const [url, options] = send.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails"); expect(options?.method).toBe("POST");
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(options?.headers).toEqual({ Authorization: "Bearer re_mock_fixture_only", "Content-Type": "application/json",
      "Idempotency-Key": `rewards-essential-${KEY}` });
    expect(JSON.parse(options?.body as string)).toEqual({ from: "Accqui Rewards <rewards@mail.accqui.com>",
      to: ["fixture@example.test"], reply_to: "support@accqui.com", ...input().rendered });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not inherit a shared provider key or sender", async () => {
    const send = transport();
    expect(await sendRewardsEssentialMail(input(), {
      RESEND_API_KEY: "re_shared_fixture_only", RESEND_FROM_EMAIL: "shared@mail.accqui.com",
    }, send)).toEqual(invalid);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { REWARDS_ESSENTIAL_RESEND_API_KEY: undefined }, { REWARDS_ESSENTIAL_RESEND_API_KEY: "invalid" },
    { REWARDS_ESSENTIAL_RESEND_API_KEY: "re_mock\r\nheader" }, { REWARDS_ESSENTIAL_FROM_EMAIL: undefined },
    { REWARDS_ESSENTIAL_FROM_EMAIL: "rewards@example.test" },
    { REWARDS_ESSENTIAL_FROM_EMAIL: "rewards@mail.accqui.com.evil.test" },
    { REWARDS_ESSENTIAL_FROM_EMAIL: "Rewards <rewards@mail.accqui.com>" },
    { REWARDS_ESSENTIAL_FROM_EMAIL: "rewards@mail.accqui.com\nother@example.test" },
  ])("rejects missing or unsafe dedicated sender configuration %j", async patch => {
    const send = transport(); expect(await sendRewardsEssentialMail(input(), { ...environment, ...patch }, send)).toEqual(invalid);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["rewards@mail.accqui.com", "rewards@accqui.com"])("accepts the explicitly bounded Accqui address %s", async from => {
    const send = transport();
    expect((await sendRewardsEssentialMail(input(), { ...environment, REWARDS_ESSENTIAL_FROM_EMAIL: from }, send)).outcome).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
  });

  it.each(["bad", "fixture@example.test\r\nBcc:other@example.test", "Fixture <fixture@example.test>",
    `${"a".repeat(243)}@example.test`])("rejects invalid recipient %s", async to => {
    const send = transport(); expect(await sendRewardsEssentialMail({ ...input(), to }, environment, send)).toEqual(invalid);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["", "arbitrary-key", "a".repeat(63), "a".repeat(65), "A".repeat(64), "a".repeat(63) + "g"])("rejects noncanonical delivery key %s", async deliveryKey => {
    const send = transport(); expect(await sendRewardsEssentialMail({ ...input(), deliveryKey }, environment, send)).toEqual(invalid);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { subject: "" }, { subject: "x".repeat(201) }, { subject: "unsafe\r\nsubject" },
    { html: "" }, { text: "" }, { html: "x".repeat(200_000) }, { html: "€".repeat(70_000) },
  ])("rejects invalid or oversized payload before HTTP (case %#)", async patch => {
    const send = transport(); const original = input();
    expect(await sendRewardsEssentialMail({ ...original, rendered: { ...original.rendered, ...patch } }, environment, send)).toEqual(invalid);
    expect(send).not.toHaveBeenCalled();
  });

  it("accepts exactly the maximum combined UTF-8 body size", async () => {
    const send = transport(); const original = input();
    expect((await sendRewardsEssentialMail({ ...original, rendered: { ...original.rendered,
      html: "x".repeat(199_999), text: "x" } }, environment, send)).outcome).toBe("sent");
  });

  it("uses the same key for explicit identical transport attempts, without an internal retry", async () => {
    const send = transport();
    await sendRewardsEssentialMail(input(), environment, send); await sendRewardsEssentialMail(input(), environment, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][1]?.headers).toEqual(send.mock.calls[1][1]?.headers);
    expect(send.mock.calls[0][1]?.body).toEqual(send.mock.calls[1][1]?.body);
  });

  it.each([400, 401, 409, 429, 500, 503])("HTTP %s is held with one call and no raw body echo", async status => {
    const send = transport(); const bodyReader = vi.fn().mockResolvedValue({ email: "sensitive@example.test", key: "do-not-echo" });
    send.mockResolvedValue({ ok: false, status, json: bodyReader } as unknown as Response);
    expect(await sendRewardsEssentialMail(input(), environment, send)).toEqual(uncertain);
    expect(send).toHaveBeenCalledOnce(); expect(bodyReader).not.toHaveBeenCalled();
  });

  it.each([{}, { id: null }, { id: 1 }, { id: "" }, { id: "raw response: sensitive@example.test" },
    { id: "_not-canonical" }, { id: "x".repeat(129) }])("missing or invalid acceptance %j is never retried", async body => {
    const send = transport(); send.mockResolvedValue(Response.json(body));
    expect(await sendRewardsEssentialMail(input(), environment, send)).toEqual(uncertain);
    expect(send).toHaveBeenCalledOnce();
  });

  it("accepts the database's exact provider identifier size boundary", async () => {
    const send = transport(); send.mockResolvedValue(Response.json({ id: "x".repeat(128) }));
    expect(await sendRewardsEssentialMail(input(), environment, send))
      .toEqual({ outcome: "sent", providerMessageId: "x".repeat(128) });
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    new Error("Network failed: sensitive@example.test"), new DOMException("Timed out with secret detail", "TimeoutError"),
    new DOMException("Request aborted", "AbortError"),
  ])("transport error is held, sanitized and never retried", async error => {
    const send = transport(); send.mockRejectedValue(error);
    expect(await sendRewardsEssentialMail(input(), environment, send)).toEqual(uncertain);
    expect(send).toHaveBeenCalledOnce();
  });

  it("an unreadable successful response remains unknown rather than creating a retry", async () => {
    const send = transport(); send.mockResolvedValue(new Response("not-json", { status: 200 }));
    expect(await sendRewardsEssentialMail(input(), environment, send)).toEqual(uncertain);
    expect(send).toHaveBeenCalledOnce();
  });
});
