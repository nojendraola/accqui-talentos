import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ mutate: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: runtime.revalidate }));
vi.mock("@/lib/rewards/admin-loyalty", async original => ({
  ...await original<typeof import("@/lib/rewards/admin-loyalty")>(), adminLoyaltyTransport: { mutate: runtime.mutate },
}));
import { loyaltyAdminAction } from "@/app/admin/rewards/loyalty/actions";
import { AdminLoyaltyError, adminLoyaltyPin } from "@/lib/rewards/admin-loyalty";
import { item } from "./newconnected-loyalty-admin-test-data";
function form(operation = "reviews", patch: Record<string, string> = {}) {
  const result = new FormData();
  for (const [key, value] of Object.entries({ operation, confirm: "on", ...(operation === "reviews" ? { validUntil: "2026-10-07T12:00" } : {}), ...patch })) result.append(key, value);
  return result;
}
beforeEach(() => { vi.resetAllMocks(); runtime.mutate.mockResolvedValue(item); });
afterEach(() => vi.restoreAllMocks());
describe("loyalty server actions, transport doubles only", () => {
  it.each(["reviews", "publish", "revoke"])("%s awaits checked commit, uses exact fields and revalidates only the owned route", async operation => {
    const state = await loyaltyAdminAction(adminLoyaltyPin(item), { approved: true, userId: "forged" }, form(operation));
    expect(runtime.mutate).toHaveBeenCalledWith(operation, adminLoyaltyPin(item), { confirm: true,
      ...(operation === "reviews" ? { validUntil: "2026-10-07T12:00:00.000Z" } : {}) });
    expect(state).toMatchObject({ status: "committed", reloadRequired: false });
    expect(runtime.revalidate).toHaveBeenCalledExactlyOnceWith("/admin/rewards/loyalty");
    expect(state).not.toHaveProperty("credential"); expect(state).not.toHaveProperty("item");
  });
  it("does not confirm or revalidate before the durable transport resolves", async () => {
    let resolve!: (value: typeof item) => void;
    runtime.mutate.mockImplementation(() => new Promise(r => { resolve = r; }));
    const result = loyaltyAdminAction(adminLoyaltyPin(item), null, form("publish"));
    expect(runtime.revalidate).not.toHaveBeenCalled(); resolve(item);
    expect((await result).status).toBe("committed");
  });
  it.each(["", "2026-02-30T12:00", "2026-10-07T12:00Z", "2026-10-07T12:00:00", "2026-10-07T12:00+01:00"])("rejects invalid/implicit-zone expiry %s", async validUntil => {
    expect(await loyaltyAdminAction(adminLoyaltyPin(item), null, form("reviews", { validUntil }))).toMatchObject({ status: "error", reloadRequired: false });
    expect(runtime.mutate).not.toHaveBeenCalled(); expect(runtime.revalidate).not.toHaveBeenCalled();
  });
  it.each(["duplicate", "extra", "file"])("rejects expanded form %s without transport", async kind => {
    const data = form();
    if (kind === "duplicate") data.append("confirm", "on");
    if (kind === "extra") data.append("approved", "true");
    if (kind === "file") data.set("validUntil", new Blob(["private"]), "evidence.txt");
    expect((await loyaltyAdminAction(adminLoyaltyPin(item), null, data)).status).toBe("error"); expect(runtime.mutate).not.toHaveBeenCalled();
  });
  it("missing confirmation never becomes literal approval", async () => {
    runtime.mutate.mockRejectedValue(new AdminLoyaltyError("invalid"));
    expect((await loyaltyAdminAction(adminLoyaltyPin(item), null, form("publish", { confirm: "true" }))).status).toBe("error");
    expect(runtime.mutate).toHaveBeenCalledWith("publish", adminLoyaltyPin(item), { confirm: false });
  });
  it.each([new AdminLoyaltyError("unavailable", true), new AdminLoyaltyError("conflict"), new Error("PRIVATE_RESPONSE_SECRET")])("unknown/conflicted write locks until reload and never claims unchanged state", async error => {
    runtime.mutate.mockRejectedValue(error);
    const result = await loyaltyAdminAction(adminLoyaltyPin(item), null, form("publish"));
    expect(result).toMatchObject({ status: "error", reloadRequired: true });
    expect(result.message).toContain("do not automatically retry"); expect(result.message).not.toMatch(/PRIVATE_RESPONSE|Nothing was changed|Publication recorded/);
    expect(runtime.revalidate).not.toHaveBeenCalled(); expect(runtime.mutate).toHaveBeenCalledTimes(1);
  });
  it.each(["disabled", "forbidden", "origin"] as const)("%s refusal remains actionable without guessing publication", async code => {
    runtime.mutate.mockRejectedValue(new AdminLoyaltyError(code));
    expect(await loyaltyAdminAction(adminLoyaltyPin(item), null, form("publish"))).toMatchObject({ status: "error", reloadRequired: false });
    expect(runtime.revalidate).not.toHaveBeenCalled();
  });
  it("successful commit plus failed refresh cannot become an automatic retry", async () => {
    runtime.revalidate.mockImplementation(() => { throw new Error("PRIVATE_RENDER_ERROR"); });
    const result = await loyaltyAdminAction(adminLoyaltyPin(item), null, form("revoke"));
    expect(result).toMatchObject({ status: "committed", reloadRequired: true });
    expect(result.message).toContain("Publication revoked"); expect(result.message).toContain("Reload"); expect(result.message).not.toContain("PRIVATE_RENDER_ERROR");
  });
});
