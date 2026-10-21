import { afterEach, describe, expect, it, vi } from "vitest";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rewards/gateway", () => ({ customerAccessToken: auth }));
import { scanningAvailable, scanningMode, staffCall, forwardDevice } from "@/lib/events/scanning/server";
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe("archived website scanner transport", () => {
  it.each(["session", "development"])("stays closed with %s and enable flags true", async mode => {
    vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_API_BASE_URL", "http://127.0.0.1:8181"); vi.stubEnv("EVENTS_EVENT_STAFF_AUTH", mode); vi.stubEnv("EVENTS_DEV_EVENT_STAFF_REF", "dev:archive");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect(scanningMode()).toBe("off"); expect(scanningAvailable()).toBe(false);
    await expect(staffCall("events/a", { method: "POST" })).rejects.toMatchObject({ code: "scanning_unavailable" });
    expect(await forwardDevice("admissions", "POST", "Bearer synthetic", "{}")).toBeNull();
    expect(auth).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});
