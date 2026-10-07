import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startCatalogueRefresh, CATALOGUE_REFRESH_INTERVAL_MS } from "@/lib/rewards/catalogue-refresh";

function surfaces() {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", activeElement: null as unknown });
  const win = Object.assign(new EventTarget(), { setInterval, clearInterval });
  return { doc, win, start: (callback: () => void) => startCatalogueRefresh(callback, doc as unknown as Document, win as unknown as Window) };
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-07T12:00:00Z")); });
afterEach(() => vi.useRealTimers());
describe("active catalogue refresh lifecycle", () => {
  it("refreshes browsing tabs, without writes, every 30 seconds and on refocus", () => {
    const fixture = surfaces(); const refresh = vi.fn(); const stop = fixture.start(refresh);
    vi.advanceTimersByTime(CATALOGUE_REFRESH_INTERVAL_MS); expect(refresh).toHaveBeenCalledOnce();
    fixture.win.dispatchEvent(new Event("focus")); expect(refresh).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(6_000); fixture.win.dispatchEvent(new Event("focus")); expect(refresh).toHaveBeenCalledTimes(2);
    stop(); vi.advanceTimersByTime(60_000); fixture.win.dispatchEvent(new Event("focus")); expect(refresh).toHaveBeenCalledTimes(2);
  });
  it("does not poll hidden tabs or interrupt somebody typing", () => {
    const fixture = surfaces(); const refresh = vi.fn(); const stop = fixture.start(refresh);
    fixture.doc.visibilityState = "hidden"; vi.advanceTimersByTime(60_000); expect(refresh).not.toHaveBeenCalled();
    fixture.doc.visibilityState = "visible";
    fixture.doc.activeElement = { matches: () => true, isContentEditable: false };
    vi.advanceTimersByTime(30_000); fixture.win.dispatchEvent(new Event("focus")); expect(refresh).not.toHaveBeenCalled();
    fixture.doc.activeElement = { matches: () => false, isContentEditable: true };
    vi.advanceTimersByTime(30_000); expect(refresh).not.toHaveBeenCalled();
    fixture.doc.activeElement = null; fixture.doc.dispatchEvent(new Event("visibilitychange")); expect(refresh).toHaveBeenCalledOnce();
    stop();
  });
});
