import { describe, expect, it, vi } from "vitest";
import { createOffersDeskApiClient, OffersDeskApiError } from "@/lib/offers-desk/api-client";
import { RewardsApiCredentialError } from "@/lib/rewards/api-credential";

import { parseRecipient } from "@/lib/offers-desk/validation";

const ID = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";

describe("Offers Desk Rewards API client", () => {
  it("reports a missing or rejected session as sign-in required without contacting the API", async () => {
    const fetcher = vi.fn();
    const client = createOffersDeskApiClient({
      origin: "https://rewards-api.example.test",
      credential: async () => { throw new RewardsApiCredentialError("unauthenticated"); },
      fetcher,
    });
    await expect(client.access()).rejects.toMatchObject({ status: 401, message: "Please sign in again." });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps unavailable identity authority distinct from a rejected session", async () => {
    const fetcher = vi.fn();
    const client = createOffersDeskApiClient({
      origin: "https://rewards-api.example.test",
      credential: async () => { throw new RewardsApiCredentialError("unavailable"); },
      fetcher,
    });
    await expect(client.access()).rejects.toMatchObject({ status: 503 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses the verified bearer credential and no-store for access checks", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ userId: "identity-uid", role: "desk" }));
    const client = createOffersDeskApiClient({
      origin: "https://rewards-api.example.test/path-is-ignored",
      credential: async () => "verified-session",
      fetcher,
    });

    await expect(client.access()).resolves.toEqual({ userId: "identity-uid", role: "desk" });
    expect(fetcher).toHaveBeenCalledWith("https://rewards-api.example.test/v1/web/offers-desk/access", expect.objectContaining({
      cache: "no-store",
      redirect: "error",
      headers: expect.objectContaining({ authorization: "Bearer verified-session", accept: "application/json" }),
    }));
  });

  it.each(["email", "phone", "both"])("checks duplicates with only contact fields from a full %s recipient", async (kind) => {
    const form = new FormData();
    form.set("fullName", "Desk recipient");
    form.set("address", "Example address");
    form.set("notes", "Desk notes");
    form.set("spunWheel", "on");
    form.set("gaveFeedback", "on");
    form.set("marketingConsent", "on");
    if (kind !== "phone") {
      form.set("email", "person@example.test");
      form.set("emailConsent", "on");
    }
    if (kind !== "email") form.set("phone", "+447700900123");
    const person = parseRecipient(form);
    expect(person.ok).toBe(true);
    if (!person.ok) throw new Error(person.error);
    const fetcher = vi.fn().mockResolvedValue(Response.json({ recipientIds: [ID] }));
    const client = createOffersDeskApiClient({
      origin: "https://rewards-api.example.test",
      credential: async () => "verified-session",
      fetcher,
    });
    const submissionKey = "8c552a58-b358-45b8-9226-fb32df492dac";
    await expect(client.duplicateRecipients(person.value, submissionKey)).resolves.toEqual({ recipientIds: [ID] });
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://rewards-api.example.test/v1/web/offers-desk/recipients/duplicate-check");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      contact: {
        ...(kind !== "phone" ? { email: "person@example.test" } : {}),
        ...(kind !== "email" ? { phone: "+447700900123" } : {}),
      },
      submissionKey,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("sends recipient creation under the submission idempotency key", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({
      recipientId: ID,
      replayed: false,
      vouchers: [{ id: ID, code: "ACV-234567", offerKey: "uyare:25pc-off" }],
    }));
    const client = createOffersDeskApiClient({
      origin: "https://rewards-api.example.test",
      credential: async () => "verified-session",
      fetcher,
    });
    const submissionKey = "8c552a58-b358-45b8-9226-fb32df492dac";

    await client.createRecipient(
      { email: "person@example.test", emailConsent: true, marketingConsent: false, spunWheel: true, gaveFeedback: false },
      [{
        code: "ACV-234567", offerKey: "uyare:25pc-off", partnerId: "uyare", partnerName: "UYARE",
        offerTitle: "25% off", terms: "Voucher terms.", validUntil: "2026-10-26", offerLimit: 50,
      }],
      submissionKey,
    );

    const [, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual(expect.objectContaining({ "idempotency-key": submissionKey }));
    expect(JSON.parse(String(init.body))).toMatchObject({ submissionKey, recipient: { email: "person@example.test" } });
  });

  it("keeps downstream prose private and exposes only stable refusal metadata", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({
      code: "offer_limit_reached",
      message: "private downstream diagnostics",
      details: { offerKey: "uyare:25pc-off", email: "must-not-cross@example.test" },
    }, { status: 409 }));
    const client = createOffersDeskApiClient({
      origin: "https://rewards-api.example.test",
      credential: async () => "verified-session",
      fetcher,
    });

    const rejection = client.addVouchers(ID, []);
    await expect(rejection).rejects.toMatchObject({
      status: 409, code: "offer_limit_reached", offerKey: "uyare:25pc-off",
    });
    await expect(rejection).rejects.not.toThrow("private downstream diagnostics");
  });

  it("fails closed when a successful response does not match the contract", async () => {
    const client = createOffersDeskApiClient({
      origin: "https://rewards-api.example.test",
      credential: async () => "verified-session",
      fetcher: vi.fn().mockResolvedValue(Response.json({ role: "owner", userId: "identity-uid" })),
    });

    await expect(client.access()).rejects.toEqual(expect.objectContaining<Partial<OffersDeskApiError>>({ status: 502 }));
  });
});
