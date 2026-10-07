export const CATALOGUE_REFRESH_INTERVAL_MS = 30_000;

/** Injectable browser lifecycle for deterministic tests; never issues a write. */
export function startCatalogueRefresh(refresh: () => void, doc: Document, win: Window): () => void {
  let lastRefresh = 0;
  const update = () => {
    if (doc.visibilityState !== "visible") return;
    const active = doc.activeElement;
    if (active && ((active as HTMLElement).matches("input,textarea,select") || (active as HTMLElement).isContentEditable)) return;
    const now = Date.now();
    if (now - lastRefresh < 5_000) return;
    lastRefresh = now;
    refresh();
  };
  const timer = win.setInterval(update, CATALOGUE_REFRESH_INTERVAL_MS);
  win.addEventListener("focus", update);
  doc.addEventListener("visibilitychange", update);
  return () => {
    win.clearInterval(timer);
    win.removeEventListener("focus", update);
    doc.removeEventListener("visibilitychange", update);
  };
}
