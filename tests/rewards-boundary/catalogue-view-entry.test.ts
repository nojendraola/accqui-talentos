// Hook/action doubles, not live authentication or a database write test.
import { beforeEach, describe, expect, it, vi } from "vitest";
const hooks = vi.hoisted(() => ({ ref: { current: null as string | null }, record: vi.fn(), prepare: vi.fn() }));
vi.mock("react", () => ({ useRef: () => hooks.ref, useEffect: (effect: () => void) => effect() }));
vi.mock("@/app/app/catalogue-actions", () => ({ recordPartnerRecentView: hooks.record }));
import { PartnerRecentView } from "@/components/rewards/PartnerRecentView";
beforeEach(() => { hooks.ref.current = null; vi.resetAllMocks(); hooks.record.mockResolvedValue(undefined); });
describe("business page entry versus catalogue refresh", () => {
  it("records once on entry, not on polling render or strict-effect replay", () => {
    PartnerRecentView({ partnerId: "11111111-1111-4111-8111-111111111111" });
    PartnerRecentView({ partnerId: "11111111-1111-4111-8111-111111111111" });
    expect(hooks.record).toHaveBeenCalledOnce();
    PartnerRecentView({ partnerId: "22222222-2222-4222-8222-222222222222" });
    expect(hooks.record).toHaveBeenCalledTimes(2);
  });
  it("does not retry an unknown record outcome during refresh", async () => {
    hooks.record.mockRejectedValue(new Error("Synthetic unknown outcome"));
    PartnerRecentView({ partnerId: "11111111-1111-4111-8111-111111111111" });
    await Promise.resolve();
    PartnerRecentView({ partnerId: "11111111-1111-4111-8111-111111111111" });
    expect(hooks.record).toHaveBeenCalledOnce();
  });
});
