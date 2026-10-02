import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/rewards/native-wallet-transport", () => ({ nativeWalletTransport: { createAddLink: mocks.create },
  NativeWalletError: class extends Error { constructor(readonly code: string) { super("Synthetic wallet refusal"); } } }));
import { requestNativeWalletLink } from "@/app/app/card/actions";
import { NativeWalletError } from "@/lib/rewards/native-wallet-transport";
const form = () => { const input = new FormData(); input.set("platform", "apple"); return input; };
beforeEach(() => vi.resetAllMocks());
describe("explicit native wallet server action", () => {
  it("ignores browser previous-state authority and returns only the validated transport capability", async () => {
    const link = { platform: "apple" as const, url: "https://wallet.test/synthetic", expiresAt: "2026-10-03T12:05:00.000Z" };
    mocks.create.mockResolvedValue(link); const input = form(); input.set("$ACTION_REF_synthetic", "framework metadata");
    expect(await requestNativeWalletLink({ status: "ready", link: { ...link, url: "https://evil.test" } }, input)).toEqual({ status: "ready", link });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith("apple");
  });
  it.each(["memberId", "balance", "url", "bearer", "platform"])("rejects additional or repeated body field %s before dispatch", async (field) => {
    const input = form(); input.append(field, "untrusted");
    expect((await requestNativeWalletLink({ status: "idle" }, input)).status).toBe("failed"); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("rejects missing, unsupported and file platform input", async () => {
    for (const value of [null, "samsung", new Blob(["apple"])]) {
      const input = new FormData(); if (value !== null) input.set("platform", value);
      expect((await requestNativeWalletLink({ status: "idle" }, input)).status).toBe("failed");
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each(["disabled", "authentication", "origin", "unavailable"])("keeps %s refusal honest, sanitised and without a link", async (code) => {
    mocks.create.mockRejectedValue(new NativeWalletError(code as "unavailable"));
    const state = await requestNativeWalletLink({ status: "idle" }, form()); expect(state.status).toBe("failed");
    expect(state).not.toHaveProperty("link"); expect(JSON.stringify(state)).not.toMatch(/Synthetic|Bearer|https:/);
    expect(mocks.create).toHaveBeenCalledOnce();
  });
  it("does not retry an unknown outcome or claim that a pass was added", async () => {
    mocks.create.mockRejectedValue(new Error("private diagnostic and synthetic bearer"));
    const state = await requestNativeWalletLink({ status: "idle" }, form()); expect(state).toMatchObject({ status: "failed" });
    expect(JSON.stringify(state)).toContain("no pass has been confirmed"); expect(JSON.stringify(state)).not.toContain("private diagnostic"); expect(mocks.create).toHaveBeenCalledOnce();
  });
});
