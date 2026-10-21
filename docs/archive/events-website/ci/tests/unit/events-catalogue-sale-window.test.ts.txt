import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findCatalogueEvent, listCatalogueEvents } from "@/lib/events/catalogue";
import { isOnSaleAt } from "@/lib/events/preview-fixtures";

const serviceEvent = {
  id: "event", title: "Test event", description: "Test description", venue: { name: "Venue", address: "Street", city: "Leeds" },
  startsAt: "2027-01-01T19:00:00Z", endsAt: "2027-01-01T22:00:00Z", timezone: "Europe/London", entryConditions: [],
  regularPence: 1200, minimumPence: 1000, allocation: 20, remaining: 20, pricingVersion: 1,
  salesOpenAt: "2026-12-01T10:00:00Z", salesCloseAt: "2027-01-01T18:00:00Z",
};
const fetchMock = vi.fn();
describe("catalogue sale-window projection", () => {
  beforeEach(() => {
    vi.stubEnv("EVENTS_SURFACE_ENABLED", "true");
    vi.stubEnv("EVENTS_API_BASE_URL", "http://events.test");
    vi.stubGlobal("fetch", fetchMock.mockReset());
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("preserves service windows for both list and detail", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [serviceEvent] })).mockResolvedValueOnce(Response.json(serviceEvent));
    const [listed] = await listCatalogueEvents();
    const detail = await findCatalogueEvent("event");
    for (const event of [listed, detail!]) {
      expect(event.salesOpenAt).toBe(serviceEvent.salesOpenAt);
      expect(event.salesCloseAt).toBe(serviceEvent.salesCloseAt);
      expect(isOnSaleAt(event, new Date("2026-11-01"))).toBe(false);
      expect(isOnSaleAt(event, new Date("2027-01-01T18:00:00Z"))).toBe(false);
    }
  });
  it("does not turn malformed reads into an empty catalogue or missing event", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ items: [{}] })).mockResolvedValueOnce(Response.json({}));
    await expect(listCatalogueEvents()).rejects.toThrow("malformed");
    await expect(findCatalogueEvent("event")).rejects.toThrow("malformed");
  });
});
