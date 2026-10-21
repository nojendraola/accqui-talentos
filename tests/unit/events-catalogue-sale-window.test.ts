import { afterEach, expect, it, vi } from "vitest";
import { eventsApiBaseUrl, findCatalogueEvent, listCatalogueEvents } from "@/lib/events/catalogue";
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it("archived catalogue never calls the service or exposes production fixtures", async () => {
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_PREVIEW_ENABLED", "true"); vi.stubEnv("EVENTS_API_BASE_URL", "http://127.0.0.1:8181");
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  expect(eventsApiBaseUrl()).toBeNull(); await expect(listCatalogueEvents()).rejects.toThrow(); await expect(findCatalogueEvent("a")).rejects.toThrow(); expect(fetch).not.toHaveBeenCalled();
});
