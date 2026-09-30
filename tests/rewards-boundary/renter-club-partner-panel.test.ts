import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clubConfirmationIsLive, type ClubRedemption } from "@/lib/rewards/renter-club-contract";
import type { getClubPartnerSummary } from "@/lib/rewards/renter-club-partner";

const mocks = vi.hoisted(() => ({ activity: vi.fn(), summary: vi.fn(), confirmation: vi.fn(), uuid: vi.fn() }));
vi.mock("@/lib/rewards/renter-club-partner", () => ({
  getClubPartnerActivity: mocks.activity,
  getClubPartnerSummary: mocks.summary,
}));
vi.mock("node:crypto", () => ({ randomUUID: mocks.uuid }));
vi.mock("@/components/rewards/ClubBenefitConfirm", () => ({
  ClubBenefitConfirm: (props: { partnerId: string; redemptionId: string; idempotencyKey: string }) => {
    mocks.confirmation(props);
    return createElement("button", { type: "button", "data-confirmation-id": props.redemptionId }, "Confirm benefit honoured");
  },
}));

import { ClubPartnerActivity } from "@/components/rewards/ClubPartnerActivity";

type Summary = Awaited<ReturnType<typeof getClubPartnerSummary>>;
const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const now = new Date("2026-09-30T10:00:00.000Z");
const summary: Summary = {
  periodStart: "2026-08-31T10:00:00.000Z", periodEnd: now.toISOString(),
  activationCount: 2456, honouredCount: 1888, uniqueMembers: 1534,
  repeatMembers: 674, declaredSpendCount: 1043,
  spendBands: { under_10: 137, "10_24": 211, "25_49": 307, "50_99": 251, "100_plus": 137 },
};
const privateFields = {
  email: "synthetic-private@example.test", memberName: "SYNTHETIC_PRIVATE_NAME",
  memberId: "SYNTHETIC_PRIVATE_MEMBER", rentDocument: "gs://synthetic-private/evidence.pdf",
  address: "SYNTHETIC_PRIVATE_ADDRESS",
};
function record(index = 0, patch: Partial<ClubRedemption> = {}): ClubRedemption {
  return {
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    offerId: "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78", partnerId,
    partnerName: "Synthetic business", offerTitle: "Synthetic local offer",
    terms: "Show the live reference before paying.", reference: `RCL-SYNTHETIC-${index + 1}`,
    activatedAt: "2026-09-30T09:55:00.000Z", liveUntil: "2026-09-30T10:10:00.000Z",
    status: "activated", pointsCost: 0, ...patch,
  };
}
async function render(canConfirm?: boolean): Promise<string> {
  return renderToStaticMarkup(await ClubPartnerActivity({ partnerId, ...(canConfirm === undefined ? {} : { canConfirm }) }));
}
function expectNoPrivateFields(html: string): void {
  for (const value of Object.values(privateFields)) expect(html).not.toContain(value);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  mocks.activity.mockResolvedValue([record()]);
  mocks.summary.mockResolvedValue(summary);
  mocks.uuid.mockReturnValue(key);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("actual partner club activity server panel (mocked transport and confirmation UI)", () => {
  it("defaults off, renders nothing and calls neither transport nor confirmation", async () => {
    mocks.activity.mockResolvedValue([{ ...record(), ...privateFields }]);
    mocks.summary.mockResolvedValue({ ...summary, ...privateFields });
    for (const flag of [undefined, "false", "TRUE", "true "]) {
      vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
      const html = await render(true);
      expect(html).toBe("");
      expectNoPrivateFields(html);
    }
    expect(mocks.activity).not.toHaveBeenCalled();
    expect(mocks.summary).not.toHaveBeenCalled();
    expect(mocks.confirmation).not.toHaveBeenCalled();
    expect(mocks.uuid).not.toHaveBeenCalled();
  });

  it("shows true 30-day API aggregates, not counts extrapolated from the latest 100 records", async () => {
    const latest100 = Array.from({ length: 100 }, (_, index) => ({
      ...record(index, { status: index < 60 ? "honoured" : "activated" }), ...privateFields,
    }));
    mocks.activity.mockResolvedValue(latest100);
    mocks.summary.mockResolvedValue({ ...summary, ...privateFields });
    const html = await render();
    expect(html).toContain("Last 30 days · latest 100 records shown");
    for (const [label, value] of [
      ["Customer activations", 2456], ["Benefits honoured", 1888],
      ["Unique members", 1534], ["Returning members", 674],
    ]) expect(html).toContain(`<span>${label}</span><strong>${value}</strong>`);
    expect(html).not.toContain("<strong>100</strong>");
    expect(html).not.toContain("<strong>60</strong>");
    expect(html.match(/<li>/g)).toHaveLength(100);
    expect(html).toContain("Not proof of a purchase");
    expect(html).toContain("Confirmed by your business");
    expectNoPrivateFields(html);
    expect(mocks.activity).toHaveBeenCalledExactlyOnceWith(partnerId);
    expect(mocks.summary).toHaveBeenCalledExactlyOnceWith(partnerId);
    expect(mocks.confirmation).not.toHaveBeenCalled();
  });

  it("is read-only by default even for a live activation", async () => {
    const html = await render();
    expect(html).toContain("Live activation · read-only access");
    expect(html).not.toMatch(/<button|<form|data-confirmation-id/);
    expect(mocks.confirmation).not.toHaveBeenCalled();
    expect(mocks.uuid).not.toHaveBeenCalled();
  });

  it("mounts confirmation only for a live activation when canConfirm is explicitly true", async () => {
    const live = record();
    const expired = record(1, { liveUntil: "2026-09-30T09:59:59.999Z" });
    const boundary = record(2, { liveUntil: now.toISOString() });
    const honoured = record(3, { status: "honoured" });
    mocks.activity.mockResolvedValue([live, expired, boundary, honoured]);
    const html = await render(true);
    expect(mocks.confirmation).toHaveBeenCalledExactlyOnceWith({ partnerId, redemptionId: live.id, idempotencyKey: key });
    expect(mocks.uuid).toHaveBeenCalledTimes(1);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(`data-confirmation-id="${live.id}"`);
    for (const item of [expired, boundary, honoured]) expect(html).not.toContain(`data-confirmation-id="${item.id}"`);
    expect(html.match(/Live confirmation expired · activation retained/g)).toHaveLength(2);
    expect(html).toContain("Benefit honoured");
  });

  it.each([
    { status: "activated" as const, liveUntil: "2026-09-30T09:59:59.999Z" },
    { status: "activated" as const, liveUntil: now.toISOString() },
    { status: "honoured" as const, liveUntil: "2026-09-30T10:10:00.000Z" },
  ])("exposes no confirmation for an expired or honoured record: %j", async (patch) => {
    mocks.activity.mockResolvedValue([record(0, patch)]);
    const html = await render(true);
    expect(html).not.toMatch(/<button|<form|data-confirmation-id/);
    expect(mocks.confirmation).not.toHaveBeenCalled();
    expect(mocks.uuid).not.toHaveBeenCalled();
  });

  it("does not mount confirmation for an activation whose live interval has not started", async () => {
    const future = record(0, { activatedAt: "2026-09-30T10:01:00.000Z", liveUntil: "2026-09-30T10:11:00.000Z" });
    expect(clubConfirmationIsLive(future, now.getTime())).toBe(false);
    mocks.activity.mockResolvedValue([future]);
    const html = await render(true);
    expect(html).not.toMatch(/<button|<form|data-confirmation-id/);
    expect(mocks.confirmation).not.toHaveBeenCalled();
    expect(mocks.uuid).not.toHaveBeenCalled();
  });

  it.each(["activity", "summary"] as const)("shows unavailable, not invented zero counts, when %s fails", async (source) => {
    mocks[source].mockRejectedValue(new Error(Object.values(privateFields).join(" ")));
    const html = await render(true);
    expect(html).toContain('role="status"');
    expect(html).toContain("Activity is unavailable. No numbers have been estimated.");
    expect(html).not.toMatch(/partner-metrics|<strong>0<\/strong>|No local offer activations recorded yet|optional spending reports|<button|<form/);
    expectNoPrivateFields(html);
    expect(mocks.confirmation).not.toHaveBeenCalled();
    expect(mocks.uuid).not.toHaveBeenCalled();
  });

  it("labels all spending bands as optional customer declarations, never revenue or verified sales", async () => {
    mocks.activity.mockResolvedValue([record(0, { status: "honoured", spendBand: "25_49" })]);
    const html = await render();
    expect(html).toContain("1043 optional spending reports · not verified sales");
    for (const label of ["Under £10: 137", "£10–£24.99: 211", "£25–£49.99: 307", "£50–£99.99: 251", "£100 or more: 137"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("Customer-declared range: £25–£49.99");
    expect(html).not.toMatch(/\brevenue\b|actual sales|verified purchases|<strong>£/i);
    expect(mocks.confirmation).not.toHaveBeenCalled();
  });

  it("distinguishes an authoritative empty response from an outage", async () => {
    mocks.activity.mockResolvedValue([]);
    mocks.summary.mockResolvedValue({
      ...summary, activationCount: 0, honouredCount: 0, uniqueMembers: 0,
      repeatMembers: 0, declaredSpendCount: 0,
      spendBands: { under_10: 0, "10_24": 0, "25_49": 0, "50_99": 0, "100_plus": 0 },
    });
    const html = await render();
    expect(html).toContain("latest 0 records shown");
    expect(html).toContain("No local offer activations recorded yet.");
    expect(html).toContain("<span>Customer activations</span><strong>0</strong>");
    expect(html).not.toContain("unavailable");
    expect(mocks.confirmation).not.toHaveBeenCalled();
  });
});
