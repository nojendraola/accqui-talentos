import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VOUCHER_VALID_UNTIL_LABEL } from "@/lib/offers-desk/catalogue";
import { voucherEmailKey } from "@/lib/offers-desk/email-key";
import type { IssuedVoucher } from "@/lib/offers-desk/repository";

// Producer wiring only: neither sender nor the repository reaches a provider.
// Runtime, provider, policy and route behavior have their own test suites.
const mocks = vi.hoisted(() => ({
  importRuntime: vi.fn(),
  createRuntime: vi.fn(),
  sendVoucher: vi.fn(),
  legacySend: vi.fn(),
  setEmailStatus: vi.fn(),
}));

vi.mock("@/lib/email/resend", () => ({ sendTemplateWithResult: mocks.legacySend }));
vi.mock("@/lib/offers-desk/repository", () => ({ setEmailStatus: mocks.setEmailStatus }));

const recipient = Object.freeze({
  id: "11111111-1111-4111-8111-111111111111",
  fullName: "Desk recipient",
  email: "desk-recipient@example.invalid",
  emailConsent: true,
});

// The first offer still exists with different current terms; the second was
// retired. Both must retain the original issued snapshots in either mail lane.
const vouchers: readonly IssuedVoucher[] = Object.freeze([
  Object.freeze({
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    code: "ACV-7K3P2Q",
    offerKey: "uyare:25pc-off",
    partnerId: "uyare",
    partnerName: "UYARE as issued",
    offerTitle: "Original 25% offer",
    terms: "Original agreed terms. Sunday to Thursday. Single use.",
  }),
  Object.freeze({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    code: "ACV-8L4R3S",
    offerKey: "uyare:retired-launch-offer",
    partnerId: "uyare",
    partnerName: "UYARE as issued",
    offerTitle: "Retired launch offer",
    terms: "Original launch terms retained after the offer was retired.",
  }),
]);
const ids = vouchers.map((voucher) => voucher.id);
const canonicalVouchers: readonly IssuedVoucher[] = Object.freeze([vouchers[1], vouchers[0]]);
const canonicalIds = canonicalVouchers.map((voucher) => voucher.id);
const resendKey = "desk-resend-original-batch";

async function producer() {
  return import("@/lib/offers-desk/email");
}

function expectOriginalVariables(
  vars: Record<string, unknown>,
  portalUrl: string,
  expectedVouchers: readonly IssuedVoucher[] = vouchers,
) {
  expect(vars).toMatchObject({
    recipientName: recipient.fullName,
    recipientEmail: recipient.email,
    portalUrl,
    supportEmail: "support@accqui.com",
  });
  expect(vars.vouchers).toEqual(expectedVouchers.map((voucher) => expect.objectContaining({
    code: voucher.code,
    partnerName: voucher.partnerName,
    offerTitle: voucher.offerTitle,
    terms: voucher.terms,
    validUntil: VOUCHER_VALID_UNTIL_LABEL,
    where: "UYARE, Victoria Gate, 3rd Floor, George Street, Leeds LS2 7AU",
  })));
  // Current catalogue conditions must not accompany incompatible saved terms.
  for (const voucher of vars.vouchers as Record<string, unknown>[]) {
    expect(voucher).not.toHaveProperty("when");
    expect(voucher).not.toHaveProperty("conditions");
  }
}

function expectStatus(outcome: "sent" | "failed" | "skipped", voucherIds = ids) {
  expect(mocks.setEmailStatus).toHaveBeenCalledExactlyOnceWith(voucherIds, outcome);
}

function expectNoGenericStatusUpdate() {
  expect(mocks.setEmailStatus).not.toHaveBeenCalled();
}

function expectNoSend() {
  expect(mocks.importRuntime).not.toHaveBeenCalled();
  expect(mocks.createRuntime).not.toHaveBeenCalled();
  expect(mocks.sendVoucher).not.toHaveBeenCalled();
  expect(mocks.legacySend).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", undefined);
  vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", "https://rewards.example.invalid");
  mocks.setEmailStatus.mockResolvedValue(undefined);
  mocks.sendVoucher.mockResolvedValue("sent");
  mocks.createRuntime.mockReturnValue({ sendVoucher: mocks.sendVoucher });
  mocks.legacySend.mockResolvedValue({ outcome: "sent" });
  // Re-register the dynamic import for each case, including import failures.
  vi.doMock("@/lib/messaging/rewards-essential-mail-runtime", () => {
    mocks.importRuntime();
    return { createRewardsEssentialMailRuntime: mocks.createRuntime };
  });
});

afterEach(() => {
  vi.doUnmock("@/lib/messaging/rewards-essential-mail-runtime");
  vi.unstubAllEnvs();
});

describe("Offers Desk emailVouchers mail-lane wiring", () => {
  it.each([
    { surfaceVariable: "ACCQUI_PRODUCT_SURFACE", resend: undefined },
    { surfaceVariable: "NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", resend: resendKey },
  ])("uses only the dedicated runtime when $surfaceVariable selects Rewards", async ({ surfaceVariable, resend }) => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", undefined);
    vi.stubEnv(surfaceVariable, "rewards");
    const { emailVouchers, RETENTION_NOTE } = await producer();

    await expect(emailVouchers(recipient, vouchers, resend)).resolves.toBe("sent");

    expect(mocks.importRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.createRuntime).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.sendVoucher).toHaveBeenCalledExactlyOnceWith({
      recipientId: recipient.id,
      to: recipient.email,
      vars: expect.any(Object),
      voucherIds: canonicalIds,
      occurrenceKey: voucherEmailKey(recipient.id, ids, recipient.email, resend),
    });
    const input = mocks.sendVoucher.mock.calls[0][0];
    expectOriginalVariables(input.vars, "https://accqui.com/app", canonicalVouchers);
    expect(input.vars.retentionNote).toBe(RETENTION_NOTE);
    expect(mocks.legacySend).not.toHaveBeenCalled();
    expectNoGenericStatusUpdate();
  });

  it.each([
    { batch: "original", resend: undefined },
    { batch: "explicit resend", resend: resendKey },
  ])("keeps the $batch occurrence and complete payload identical when input vouchers are reordered", async ({ resend }) => {
    const { emailVouchers } = await producer();

    await expect(emailVouchers(recipient, vouchers, resend)).resolves.toBe("sent");
    await expect(emailVouchers(recipient, canonicalVouchers, resend)).resolves.toBe("sent");

    expect(mocks.sendVoucher).toHaveBeenCalledTimes(2);
    const [firstInput] = mocks.sendVoucher.mock.calls[0];
    const [reorderedInput] = mocks.sendVoucher.mock.calls[1];
    expect(firstInput).toEqual({
      recipientId: recipient.id,
      to: recipient.email,
      vars: expect.any(Object),
      voucherIds: canonicalIds,
      occurrenceKey: voucherEmailKey(recipient.id, ids, recipient.email, resend),
    });
    expectOriginalVariables(firstInput.vars, "https://accqui.com/app", canonicalVouchers);
    expect(reorderedInput).toEqual(firstInput);
    expect(vouchers.map((voucher) => voucher.id)).toEqual(ids);
    expect(mocks.legacySend).not.toHaveBeenCalled();
    expectNoGenericStatusUpdate();
  });

  it("returns skipped without generic status updates when the default-off dedicated runtime skips", async () => {
    // Exercise the producer's outcome mapping; the real default-off gate is
    // covered by the runtime/policy suites, so its result is mocked here.
    mocks.sendVoucher.mockResolvedValue("skipped");
    const { emailVouchers } = await producer();

    await expect(emailVouchers(recipient, vouchers)).resolves.toBe("skipped");

    expect(mocks.createRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.sendVoucher).toHaveBeenCalledTimes(1);
    expect(mocks.legacySend).not.toHaveBeenCalled();
    expectNoGenericStatusUpdate();
  });

  it("returns pending without overwriting status owned by the dedicated runtime", async () => {
    mocks.sendVoucher.mockResolvedValue("pending");
    const { emailVouchers } = await producer();

    await expect(emailVouchers(recipient, vouchers, resendKey)).resolves.toBe("pending");

    expect(mocks.sendVoucher).toHaveBeenCalledExactlyOnceWith({
      recipientId: recipient.id,
      to: recipient.email,
      vars: expect.any(Object),
      voucherIds: canonicalIds,
      occurrenceKey: voucherEmailKey(recipient.id, ids, recipient.email, resendKey),
    });
    expect(mocks.legacySend).not.toHaveBeenCalled();
    expectNoGenericStatusUpdate();
  });

  it.each(["rewards", "main"])("does not send without email consent on the %s surface", async (surface) => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", surface);
    const { emailVouchers } = await producer();

    await expect(emailVouchers({ ...recipient, emailConsent: false }, vouchers)).resolves.toBe("skipped");

    expectNoSend();
    if (surface === "rewards") expectNoGenericStatusUpdate();
    else expectStatus("skipped");
  });

  it.each(["rewards", "main"])("does not send without an email address on the %s surface", async (surface) => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", surface);
    const { emailVouchers } = await producer();

    await expect(emailVouchers({ ...recipient, email: null }, vouchers)).resolves.toBe("skipped");

    expectNoSend();
    if (surface === "rewards") expectNoGenericStatusUpdate();
    else expectStatus("skipped");
  });

  it.each(["rewards", "main"])("does not send an empty voucher batch on the %s surface", async (surface) => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", surface);
    const { emailVouchers } = await producer();

    await expect(emailVouchers(recipient, [])).resolves.toBe("skipped");

    expectNoSend();
    if (surface === "rewards") expectNoGenericStatusUpdate();
    else expectStatus("skipped", []);
  });

  it.each(["import", "creation", "send"] as const)("returns failed when dedicated runtime %s throws, without using legacy or generic status writes", async (failure) => {
    if (failure === "import") mocks.importRuntime.mockImplementation(() => { throw new Error("runtime import unavailable"); });
    if (failure === "creation") mocks.createRuntime.mockImplementation(() => { throw new Error("runtime construction unavailable"); });
    if (failure === "send") mocks.sendVoucher.mockRejectedValue(new Error("runtime send unavailable"));
    const { emailVouchers } = await producer();

    // Parent requirement: import/construction failure must be "failed", not
    // "skipped". The producer's dedicated-runtime catch owns this distinction.
    await expect(emailVouchers(recipient, vouchers, resendKey)).resolves.toBe("failed");

    expect(mocks.importRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.createRuntime).toHaveBeenCalledTimes(failure === "import" ? 0 : 1);
    expect(mocks.sendVoucher).toHaveBeenCalledTimes(failure === "send" ? 1 : 0);
    expect(mocks.legacySend).not.toHaveBeenCalled();
    expectNoGenericStatusUpdate();
  });

  it.each([
    { legacyOutcome: "sent", expected: "sent" },
    { legacyOutcome: "skipped", expected: "skipped" },
    { legacyOutcome: "failed", expected: "failed" },
    { legacyOutcome: "suppressed", expected: "failed" },
  ] as const)("preserves main-surface legacy arguments and $legacyOutcome outcome mapping", async ({ legacyOutcome, expected }) => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "main");
    mocks.legacySend.mockResolvedValue({ outcome: legacyOutcome });
    const { emailVouchers, RETENTION_NOTE } = await producer();

    await expect(emailVouchers(recipient, vouchers, resendKey)).resolves.toBe(expected);

    expect(mocks.legacySend).toHaveBeenCalledExactlyOnceWith(
      "offer-vouchers",
      recipient.email,
      expect.any(Object),
      {
        entityType: "offer_recipient",
        entityId: recipient.id,
        idempotencyKey: voucherEmailKey(recipient.id, ids, recipient.email, resendKey),
      },
    );
    const vars = mocks.legacySend.mock.calls[0][2];
    expectOriginalVariables(vars, "https://rewards.example.invalid/app");
    expect(vars.retentionNote).toBe(RETENTION_NOTE);
    expect(mocks.importRuntime).not.toHaveBeenCalled();
    expect(mocks.createRuntime).not.toHaveBeenCalled();
    expect(mocks.sendVoucher).not.toHaveBeenCalled();
    expectStatus(expected);
  });

  it("preserves main-surface legacy rejection handling", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "main");
    mocks.legacySend.mockRejectedValue(new Error("legacy send unavailable"));
    const { emailVouchers } = await producer();

    await expect(emailVouchers(recipient, vouchers)).resolves.toBe("failed");

    expect(mocks.legacySend).toHaveBeenCalledTimes(1);
    expect(mocks.importRuntime).not.toHaveBeenCalled();
    expect(mocks.createRuntime).not.toHaveBeenCalled();
    expect(mocks.sendVoucher).not.toHaveBeenCalled();
    expectStatus("failed");
  });
});
