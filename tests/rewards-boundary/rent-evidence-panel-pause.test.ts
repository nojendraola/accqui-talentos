// Offline server-component rendering of the member rent panel. Synthetic history
// only; no Rewards API, identity or hosted acceptance.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ history: vi.fn() }));
vi.mock("@/lib/rewards/rent-evidence", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rewards/rent-evidence")>()),
  getRentEvidenceHistory: mocks.history,
}));
vi.mock("@/lib/rewards/evidence-cases-transport", () => ({ evidenceCasesEnabled: () => false }));
vi.mock("@/components/rewards/RentEvidenceForm", () => ({
  RentEvidenceForm: () => createElement("form", { "data-fixture": "rent-evidence-form" }, "Submit rent evidence"),
}));

import { RentEvidencePanel } from "@/components/rewards/RentEvidencePanel";

const heading = "Rent uploads are paused";
const body = "We've paused new rent uploads while we finish setting up how rent documents are kept. Your points and anything you've already uploaded are not affected. We'll reopen uploads here.";
const submission = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  tenancyMonth: "2026-09",
  status: "verified" as const,
  decisionCode: "automatic_checks_passed",
  pointsAwarded: 725,
  createdAt: "2026-09-22T10:00:00.000Z",
};
const escape = (text: string) => text.replaceAll("'", "&#x27;");
const render = async () => renderToStaticMarkup(await RentEvidencePanel());

beforeEach(() => {
  vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "true");
  mocks.history.mockResolvedValue([submission]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("rent panel upload pause", () => {
  it("replaces the form with the paused copy and still shows rent history", async () => {
    vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
    const html = await render();
    expect(html).toContain(`<h2 id="rent-uploads-paused-title">${heading}</h2>`);
    expect(html).toContain(escape(body));
    expect(html).not.toContain("rent-evidence-form");
    expect(html).not.toContain("<form");
    expect(html).toContain("Your submissions");
    expect(html).toContain("September 2026");
    expect(html).toContain("+725 pts");
    expect(mocks.history).toHaveBeenCalledTimes(1);
    expect(html).not.toMatch(/deleted|removed|Opening soon|not open yet/i);
  });

  it("keeps the history outage message honest while paused", async () => {
    vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
    mocks.history.mockRejectedValue(new Error("history unavailable"));
    const html = await render();
    expect(html).toContain(heading);
    expect(html).toContain("We can’t show your past submissions right now.");
  });

  it.each([undefined, "false", "TRUE", "1"])("renders the unchanged form and history when the pause flag is %j", async (value) => {
    if (value !== undefined) vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", value);
    const html = await render();
    expect(html).toContain("rent-evidence-form");
    expect(html).not.toContain(heading);
    expect(html).toContain("September 2026");
  });

  it("keeps the pre-launch copy, with no history read, when rent evidence is disabled even if paused", async () => {
    vi.stubEnv("REWARDS_RENT_EVIDENCE_ENABLED", "false");
    vi.stubEnv("REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED", "true");
    const html = await render();
    expect(html).toContain("Rent checks are not open yet");
    expect(html).not.toContain(heading);
    expect(html).not.toContain("rent-evidence-form");
    expect(mocks.history).not.toHaveBeenCalled();
  });
});
