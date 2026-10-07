// Mocked actions: no hosted grant, database persistence or mutation is exercised.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ authorize: vi.fn(), credential: vi.fn(), command: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.authorize }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/rewards/web-admin-ops", () => ({ WEB_ADMIN_COMMANDS: ["catalogue.partner.publish"], COMMANDS_REQUIRING_REASON: new Set(), runAdminCommand: mocks.command }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { saveAdminLocation, saveAdminOffer } from "@/app/admin/rewards/operations-actions";
import { adminCatalogueRetry } from "@/lib/rewards/admin-catalogue-form";

const partnerId = "00000000-0000-4000-8000-000000000001", key = "00000000-0000-4000-8000-000000000002", existingId = "00000000-0000-4000-8000-000000000003";
function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [field, value] of Object.entries({ partnerId, idempotencyKey: key, ...values })) result.set(field, value);
  return result;
}
const offer = () => form({ title: "Edited benefit", type: "discount", discountPercent: "10", terms: "Retain these edited terms", validFrom: "2026-10-01", validTo: "2026-10-31", status: "draft" });
const location = () => form({ locationId: existingId, name: "Venue", address: "Edited address", postcode: "AB1 2CD", latitude: "51", longitude: "0", "opens-1": "12:00", "closes-1": "14:00" });
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  mocks.authorize.mockResolvedValue({ role: "super_admin" }); mocks.credential.mockResolvedValue("private-session");
  mocks.command.mockImplementation(async (_token, command) => ({ state: "ok", data: { status: "authorised", resourceId: command.resourceId, auditId: "synthetic-audit" } }));
});
afterEach(() => vi.unstubAllEnvs());
describe("admin catalogue draft and hours recovery", () => {
  it("returns field feedback and the submitted offer instead of throwing or redirecting on validation", async () => {
    const request = offer(); request.set("discountPercent", "200");
    const result = await saveAdminOffer(request);
    expect(result).toMatchObject({ status: "failed", values: { title: ["Edited benefit"], terms: ["Retain these edited terms"], discountPercent: ["200"] }, fieldErrors: { discountPercent: expect.any(String) } });
    expect(mocks.command).not.toHaveBeenCalled(); expect(mocks.authorize).not.toHaveBeenCalled();
  });
  it("retains a rejected existing offer and rotates the key for a corrected request", async () => {
    mocks.command.mockResolvedValue({ state: "ok", data: { status: "denied", kind: "validation", message: "PRIVATE_API_DIAGNOSTIC" } });
    const request = offer(); request.set("offerId", existingId);
    const result = await saveAdminOffer(request);
    expect(result).toMatchObject({ status: "failed", values: { offerId: [existingId], title: ["Edited benefit"] } });
    expect(result.idempotencyKey).not.toBe(key); expect(result.message).not.toContain("PRIVATE_API_DIAGNOSTIC");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("keeps create record, payload and key identical across an unknown-outcome retry", async () => {
    mocks.command.mockResolvedValue({ state: "unavailable" });
    const result = await saveAdminOffer(offer());
    expect(result).toMatchObject({ status: "unknown", idempotencyKey: key });
    expect(result.message).not.toMatch(/Nothing was changed|did not save/);
    await saveAdminOffer(adminCatalogueRetry(result.values!));
    expect(mocks.command.mock.calls[1]).toEqual(mocks.command.mock.calls[0]);
    expect(mocks.command.mock.calls[0][1].resourceId).toBe(key);
  });
  it("returns to the exact confirmed offer editor only after matching acknowledgement", async () => {
    const request = offer(); request.set("offerId", existingId);
    await expect(saveAdminOffer(request)).resolves.toMatchObject({ status: "done", destination: `/admin/rewards/partners?business=${partnerId}&saved=1#offer-${existingId}` });
    expect(mocks.authorize).toHaveBeenCalledOnce();
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/rewards", "layout");
    expect(mocks.revalidate).toHaveBeenCalledWith("/rent-rewards");
    expect(mocks.revalidate).toHaveBeenCalledWith("/app/[[...section]]", "page");
    mocks.command.mockResolvedValue({ state: "ok", data: { status: "authorised", resourceId: key } });
    await expect(saveAdminOffer(request)).resolves.toMatchObject({ status: "unknown" });
  });
  it("distinguishes pending second approval from a confirmed save", async () => {
    mocks.command.mockResolvedValue({ state: "ok", data: { status: "pending_server_authorisation", resourceId: key } });
    await expect(saveAdminOffer(offer())).resolves.toMatchObject({ status: "pending", values: { title: ["Edited benefit"] } });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("refuses a partial day even when another day has a complete period", async () => {
    const request = location(); request.set("opens-2", "17:00"); request.set("closes-2", "");
    await expect(saveAdminLocation(request)).resolves.toMatchObject({ status: "failed", fieldErrors: { "opens-2": expect.stringContaining("Tuesday") }, values: { "opens-2": ["17:00"] } });
    expect(mocks.command).not.toHaveBeenCalled();
  });
  it("preserves every repeated period during an unrelated address update", async () => {
    const request = location(); request.append("opens-1", "17:00"); request.append("closes-1", "22:00");
    await expect(saveAdminLocation(request)).resolves.toMatchObject({ status: "done" });
    const command = mocks.command.mock.calls[0][1];
    expect(command.payload.address).toBe("Edited address");
    expect(JSON.parse(command.payload.openingHours)).toEqual([{ day: 1, opens: "12:00", closes: "14:00" }, { day: 1, opens: "17:00", closes: "22:00" }]);
  });
  it("does not treat absent coordinates as a trusted zero", async () => {
    const request = location(); request.delete("latitude");
    await expect(saveAdminLocation(request)).resolves.toMatchObject({ status: "failed", fieldErrors: { latitude: expect.any(String) } });
    expect(mocks.command).not.toHaveBeenCalled();
  });
  it("still fails closed without current authority or the exact operations flag", async () => {
    mocks.authorize.mockRejectedValue(new Error("private"));
    await expect(saveAdminOffer(offer())).resolves.toMatchObject({ status: "failed" }); expect(mocks.command).not.toHaveBeenCalled();
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false"); mocks.authorize.mockClear();
    await expect(saveAdminLocation(location())).resolves.toMatchObject({ status: "failed" }); expect(mocks.authorize).not.toHaveBeenCalled();
  });
});
