import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ submit: vi.fn(), access: vi.fn(), revalidate: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access }));
vi.mock("@/lib/rewards/partner-workspace", () => ({
  submitPartnerCommand: mocks.submit, isPartnerRedemptionEnabled: () => false, validatePartnerRedemption: vi.fn(),
  PartnerWorkspaceError: class extends Error { constructor(message: string, readonly status?: number) { super(message); } },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
import { savePartnerOffer, updatePartnerProfile, updatePartnerLocation } from "@/app/partners/portal/actions";
import { initialPartnerFormState } from "@/app/partners/portal/form-state";
import { PartnerWorkspaceError } from "@/lib/rewards/partner-workspace";

const partner = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const resource = "e40f2b5c-47ec-4693-b675-599ef94aaf37";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const initial = initialPartnerFormState(key);
function form(values: Record<string, string> = {}) {
  const result = new FormData();
  for (const [name, value] of Object.entries({ partnerId: partner, idempotencyKey: key, ...values })) result.set(name, value);
  return result;
}
const offer = () => form({ title: "Attempted draft", description: "Member benefit", type: "discount", discountPercent: "10", validFrom: "2026-10-07", validTo: "2026-11-07", terms: "Private draft terms" });
beforeEach(() => {
  vi.resetAllMocks(); mocks.access.mockResolvedValue({ state: "ready", assignments: [{ partner_id: partner, status: "active" }] });
  mocks.redirect.mockImplementation(path => { throw new Error(`REDIRECT:${path}`); });
});

describe("Business command recovery", () => {
  it("returns safe profile field errors before access or command execution", async () => {
    const result = await updatePartnerProfile(initial, form({ displayName: "  ", category: "Cafe", description: "A valid description with enough length.", tags: "x".repeat(901), brandTint: "#101010" }));
    expect(result).toMatchObject({ status: "error", code: "invalid", idempotencyKey: key, fieldErrors: { displayName: expect.any(String), tags: expect.any(String) } });
    expect(result.values.tags).toEqual(["x".repeat(901)]); expect(mocks.access).not.toHaveBeenCalled(); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("returns malformed business and resource references as safe errors", async () => {
    const data = offer(); data.set("partnerId", "not-a-uuid");
    expect(await savePartnerOffer(initial, data)).toMatchObject({ code: "invalid", idempotencyKey: key });
    data.set("partnerId", partner); data.set("offerId", "wrong");
    expect(await savePartnerOffer(initial, data)).toMatchObject({ code: "invalid" }); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("keeps rejected update draft, resource context and key out of redirects", async () => {
    const data = offer(); data.set("offerId", resource); mocks.submit.mockRejectedValue(new PartnerWorkspaceError("private detail", 422));
    const result = await savePartnerOffer(initial, data);
    expect(result).toMatchObject({ code: "rejected", values: { title: ["Attempted draft"], terms: ["Private draft terms"], offerId: [resource] }, idempotencyKey: key, uncertain: false });
    expect(mocks.redirect).not.toHaveBeenCalled(); expect(mocks.revalidate).not.toHaveBeenCalled(); expect(result.message).not.toContain("private detail");
  });
  it("retains unknown create key for a deliberate exact retry", async () => {
    mocks.submit.mockRejectedValue(new Error("connection closed after dispatch"));
    const result = await savePartnerOffer(initial, offer());
    expect(result).toMatchObject({ uncertain: true, idempotencyKey: key, values: { title: ["Attempted draft"] } });
    await savePartnerOffer(result, offer());
    expect(mocks.submit).toHaveBeenCalledTimes(2);
    expect(mocks.submit.mock.calls[0]).toEqual(mocks.submit.mock.calls[1]); expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each([401, 403])( "keeps authentication/authorisation errors distinct from invalid fields (%i)", async status => {
    mocks.submit.mockRejectedValue(new PartnerWorkspaceError("private detail", status));
    expect(await savePartnerOffer(initial, offer())).toMatchObject({ code: status === 401 ? "authentication" : "forbidden", idempotencyKey: key, uncertain: false });
  });
  it("does not dispatch for revoked local access or a changed operation key", async () => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [] });
    expect(await savePartnerOffer(initial, offer())).toMatchObject({ code: "forbidden" });
    const data = offer(); data.set("idempotencyKey", resource);
    expect(await savePartnerOffer(initial, data)).toMatchObject({ code: "invalid" }); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("validates dates and numeric inputs before dispatch", async () => {
    const data = offer(); data.set("validTo", "2026-01-01"); data.set("pointsCost", "1.5");
    expect(await savePartnerOffer(initial, data)).toMatchObject({ code: "invalid" }); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("refreshes and renews the key only after an authoritative acknowledgement", async () => {
    const result = await savePartnerOffer(initial, offer());
    expect(result).toMatchObject({ status: "success", uncertain: false }); expect(result.idempotencyKey).not.toBe(key);
    expect(mocks.revalidate).toHaveBeenCalledWith("/partners/portal/offers"); expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.submit).toHaveBeenCalledWith(partner, expect.objectContaining({ type: "offer.create" }), key); expect(mocks.revalidate).toHaveBeenCalled();
  });
  it("rejects partial hours before dispatch and keeps complete split periods", async () => {
    const data = form({ locationId: resource, name: "Branch", address: "Synthetic address", postcode: "LE1 1AA", latitude: "52", longitude: "-1" });
    data.append("opens-1", "09:00"); data.append("closes-1", "12:00"); data.append("opens-1", "17:00"); data.append("closes-1", "");
    expect(await updatePartnerLocation(initial, data)).toMatchObject({ code: "invalid", values: { "opens-1": ["09:00", "17:00"] } });
    expect(mocks.submit).not.toHaveBeenCalled();
    data.delete("closes-1"); data.append("closes-1", "12:00"); data.append("closes-1", "21:00");
    expect(await updatePartnerLocation(initial, data)).toMatchObject({ status: "success" });
    expect(JSON.parse(mocks.submit.mock.calls[0][1].payload.openingHours)).toEqual([{ day: 1, opens: "09:00", closes: "12:00" }, { day: 1, opens: "17:00", closes: "21:00" }]);
  });
});
