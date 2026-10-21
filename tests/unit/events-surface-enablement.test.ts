import { afterEach, describe, expect, it, vi } from "vitest";
import { isEventsSurfaceEnabled, isPreviewEnabled } from "@/lib/events/preview-fixtures";
import { isArchivedEventsImageUrl, isArchivedEventsWebsitePath } from "@/lib/events/website-archive";
afterEach(() => vi.unstubAllEnvs());
describe("founder-directed permanent website archive", () => {
  it.each(["production", "development", "test"])("runtime flags cannot reopen %s", nodeEnv => {
    vi.stubEnv("NODE_ENV", nodeEnv); vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_PREVIEW_ENABLED", "true");
    expect(isEventsSurfaceEnabled()).toBe(false);
    if (nodeEnv === "production") expect(isPreviewEnabled()).toBe(false);
  });
  it.each(["/events", "/events/a/pay", "/app/events/tickets", "/staff/events/a", "/staff/event-administration/new", "/scanner", "/scanner.webmanifest", "/api/events-artwork/a.png", "/api/events-scanner/admissions", "/api/internal/events-ticket-delivery", "/admin/rewards/events", "/admin/email-templates/events-tickets", "/%65vents/a", "/events/a.html"])("archives %s", path => expect(isArchivedEventsWebsitePath(path)).toBe(true));
  it.each(["/", "/rewards", "/careers", "/rent-rewards", "/api/rewards/me", "/scanner-sw.js", "/events-about"])("preserves unrelated or retirement path %s", path => expect(isArchivedEventsWebsitePath(path)).toBe(false));
  it.each(["/events/a.png", "https://accqui.com/events/a.png", "https://www.accqui.com/accqui-nightlife.jpg"])("denies optimized archive %s", url => expect(isArchivedEventsImageUrl(url, "http://localhost:3000")).toBe(true));
  it("preserves an unrelated local or external image", () => {
    expect(isArchivedEventsImageUrl("/icon-32.png", "http://localhost:3000")).toBe(false);
    expect(isArchivedEventsImageUrl("https://other.example/events/logo.png", "http://localhost:3000")).toBe(false);
  });
});
