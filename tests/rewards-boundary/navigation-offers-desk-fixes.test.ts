import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), person: vi.fn(), duplicates: vi.fn(), add: vi.fn(), flags: vi.fn(), email: vi.fn(), update: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/offers-desk/access", () => ({ requireOffersDesk: mocks.auth, requireDeskSuperAdmin: mocks.auth, DeskAccessError: class extends Error {} }));
vi.mock("@/lib/offers-desk/repository", () => ({ getRecipient: mocks.person, findDuplicateRecipients: mocks.duplicates, addVouchers: mocks.add, markRecipientFlags: mocks.flags,
  createRecipientWithVouchers: vi.fn(), grantDeskAccess: vi.fn(), revokeDeskAccess: vi.fn(), updateRecipientContact: mocks.update, voidVoucher: vi.fn(), DeskError: class extends Error {} }));
vi.mock("@/lib/offers-desk/email", () => ({ emailVouchers: mocks.email }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { saveAtDesk, resendPersonVouchers, updatePersonDetails } from "@/app/offers-desk/actions";
import { DESK_OFFERS } from "@/lib/offers-desk/catalogue";
const id = "11111111-1111-4111-8111-111111111111";
const person = { id, fullName: "Synthetic person", email: "synthetic@example.test", phone: null, address: null, notes: null, emailConsent: true, marketingConsent: false, spunWheel: false, gaveFeedback: false, createdAt: "2026-10-07T00:00:00Z", vouchers: [] };
function form(intent = "existing") {
  const result = new FormData();
  for (const [name, value] of Object.entries({ intent, recipientId: id, submissionKey: id, email: person.email, offer: DESK_OFFERS[0].key, spunWheel: "on" })) result.set(name, value);
  return result;
}
beforeEach(() => { vi.resetAllMocks(); mocks.auth.mockResolvedValue({ role: "desk" }); mocks.person.mockResolvedValue(person); mocks.duplicates.mockResolvedValue([id]);
  mocks.add.mockResolvedValue([{ id, code: "SYNTHETIC-ONLY", offerKey: DESK_OFFERS[0].key }]); mocks.flags.mockResolvedValue(undefined); mocks.email.mockResolvedValue("sent"); });
describe("desk durable-result and bounded-list recovery", () => {
  it("preserves the resend key when delivery is pending", async () => {
    const voucher = { id, code: "SYNTHETIC-ONLY", offerKey: DESK_OFFERS[0].key, status: "issued" };
    mocks.person.mockResolvedValue({ ...person, vouchers: [voucher] });
    mocks.email.mockResolvedValue("pending");
    const request = form(); request.set("resendKey", id);
    const result = await resendPersonVouchers({ ok: false, message: "" }, request);
    expect(result).toMatchObject({ ok: false, email: "pending", nextResendKey: id });
    expect(mocks.email).toHaveBeenCalledExactlyOnceWith(expect.any(Object), [voucher], id);
  });

  it("preserves the resend key after corrected contact details leave delivery pending", async () => {
    const voucher = { id, code: "SYNTHETIC-ONLY", offerKey: DESK_OFFERS[0].key, status: "issued" };
    mocks.update.mockResolvedValue({ ...person, email: "corrected@example.test", vouchers: [voucher] });
    mocks.email.mockResolvedValue("pending");
    const request = form(); request.set("resendKey", id); request.set("email", "corrected@example.test"); request.set("emailConsent", "on");
    const result = await updatePersonDetails({ ok: false, message: "" }, request);
    expect(result).toMatchObject({ ok: false, email: "pending", nextResendKey: id });
    expect(mocks.email).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ email: "corrected@example.test" }), [voucher], id);
  });

  it("returns saved voucher codes when an ancillary activity update fails", async () => {
    mocks.flags.mockRejectedValue(new Error("Synthetic private provider error"));
    const result = await saveAtDesk({ ok: false, message: "" }, form());
    expect(result.ok).toBe(true); expect(result.issued?.[0].code).toBe("SYNTHETIC-ONLY");
    expect(result.message).toContain("Do not issue these vouchers again"); expect(result.message).not.toContain("private provider");
    expect(mocks.add).toHaveBeenCalledOnce(); expect(mocks.email).toHaveBeenCalledOnce();
  });
  it("loads actual duplicate records by authorized ID, not a capped client list", async () => {
    const result = await saveAtDesk({ ok: false, message: "" }, form("new"));
    expect(result.duplicate).toBe(true); expect(result.duplicatePeople).toEqual([person]);
    expect(mocks.person).toHaveBeenCalledWith(id); expect(mocks.add).not.toHaveBeenCalled();
  });
  it("does not claim nothing was saved after an uncertain request", async () => {
    mocks.add.mockRejectedValue(new Error("Synthetic uncertainty"));
    const result = await saveAtDesk({ ok: false, message: "" }, form());
    expect(result.message).toContain("could not confirm"); expect(result.message).not.toContain("Nothing was saved");
    expect(mocks.flags).not.toHaveBeenCalled(); expect(mocks.email).not.toHaveBeenCalled();
  });
});
