import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ enabled: vi.fn(), save: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/rewards/consent-flow", async (original) => ({ ...await original<typeof import("@/lib/rewards/consent-flow")>(), isMemberConsentFlowEnabled: mocks.enabled }));
vi.mock("@/lib/rewards/member-consents", async (original) => ({ ...await original<typeof import("@/lib/rewards/member-consents")>(), saveMemberConsents: mocks.save }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { saveMemberConsentAction } from "@/app/app/preferences/actions";
import { MemberConsentTransportError } from "@/lib/rewards/member-consents";

const onboarding = {
  mode: "onboarding", documentSet: "a".repeat(64), idempotencyKey: "22eaa74d-d73b-4fcd-98e8-b74e52b5d815",
  choices: { termsAccepted: true, privacyAcknowledged: true, marketingEmail: false },
};
beforeEach(() => { vi.resetAllMocks(); mocks.enabled.mockReturnValue(true); mocks.save.mockResolvedValue({ status: "saved" }); });
afterEach(() => vi.unstubAllEnvs());
describe("consent action boundary, mocked transport (not real identity)", () => {
  it("does nothing when the reviewed release is off", async () => {
    mocks.enabled.mockReturnValue(false);
    expect(await saveMemberConsentAction(onboarding)).toMatchObject({ ok: false });
    expect(mocks.save).not.toHaveBeenCalled(); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each([null, "data", [], {}, { ...onboarding, memberId: "forged" }, { ...onboarding, documentVersion: "forged" },
    { ...onboarding, choices: { ...onboarding.choices, termsAccepted: false } }, { ...onboarding, next: [] }])("rejects %j without transport", async (input) => {
    expect(await saveMemberConsentAction(input)).toMatchObject({ ok: false });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("passes only choices and the opaque snapshot/key; navigation is not receipt content", async () => {
    expect(await saveMemberConsentAction({ ...onboarding, next: "/app/referrals?ref=ref_example" })).toEqual({ ok: true, redirectTo: "/app/referrals?ref=ref_example" });
    expect(mocks.save).toHaveBeenCalledWith(onboarding);
    expect(mocks.revalidate).toHaveBeenCalledWith("/app/preferences");
  });
  it.each(["https://evil.example", "//evil.example", "/portal", "/admin/rewards", "/app/preferences", "/app/account/deletion"])("bounds the next destination %s", async (next) => {
    expect(await saveMemberConsentAction({ ...onboarding, next })).toEqual({ ok: true, redirectTo: "/app" });
  });
  it("saves explicit withdrawal without redirecting or requiring assent again", async () => {
    const preference = { mode: "preferences", documentSet: onboarding.documentSet, idempotencyKey: onboarding.idempotencyKey, choices: { marketingEmail: false } };
    expect(await saveMemberConsentAction(preference)).toEqual({ ok: true });
    expect(mocks.save).toHaveBeenCalledWith(preference);
  });
  it.each(["authentication", "stale", "origin", "refused", "unavailable"] as const)("refuses %s without success/navigation", async (code) => {
    mocks.save.mockRejectedValue(new MemberConsentTransportError(code));
    const result = await saveMemberConsentAction(onboarding);
    expect(result).toMatchObject({ ok: false }); expect(result).not.toHaveProperty("redirectTo");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("hides raw SQL/provider errors and keeps the original retry UUID", async () => {
    mocks.save.mockRejectedValue(new Error("private SQL credential payload"));
    expect(JSON.stringify(await saveMemberConsentAction(onboarding))).not.toContain("private SQL");
    await saveMemberConsentAction(onboarding);
    expect(mocks.save.mock.calls.every(([input]) => input.idempotencyKey === onboarding.idempotencyKey)).toBe(true);
  });
});
