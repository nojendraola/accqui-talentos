import { expect, test } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { startPublicCatalogueFixture } from "../../scripts/ci/archive-public-catalogue-fixture.mjs";

// Current production contract: old runtime enablement must not reopen Events.
// This local trap records unexpected booking transport calls, without a service.
test.describe.serial("permanent website archive and restored homepage", () => {
  let trap: Server;
  const backendCalls: string[] = [];
  const catalogueAudit: { requests: string[]; unexpected: string[] } = { requests: [], unexpected: [] };
  let catalogueFixture: Awaited<ReturnType<typeof startPublicCatalogueFixture>> | undefined;
  test.beforeAll(async () => {
    trap = createServer((request, response) => {
      backendCalls.push(`${request.method} ${request.url}`);
      response.writeHead(500); response.end("Unexpected archive backend call");
    });
    await new Promise<void>((resolve, reject) => { trap.once("error", reject); trap.listen(8181, "127.0.0.1", resolve); });
    catalogueFixture = await startPublicCatalogueFixture(catalogueAudit);
  });
  test.afterAll(async () => {
    try { await catalogueFixture?.close(); }
    finally {
      if (trap?.listening) await new Promise<void>((resolve, reject) => trap.close(error => error ? reject(error) : resolve()));
    }
    expect(backendCalls).toEqual([]);
    expect(catalogueAudit.unexpected, "CI-only public catalogue must reject no unexpected or credentialed requests").toEqual([]);
  });
  test("direct pages, staff tools, APIs and static assets reject reads and empty writes", async ({ request }) => {
    const paths = ["/events", "/events/a", "/events/a/checkout", "/events/a/pay", "/events/a/confirmation", "/app/events", "/app/events/tickets", "/app/events/a/pay", "/staff/events/a", "/staff/event-administration/new", "/staff/event-administration/a/orders", "/scanner", "/scanner.webmanifest", "/events/261715fd-dcdb-4808-a8b9-ef9aa9842c35/hero.png", "/events/a.html", "/%65vents/a", "/api/events-artwork/a.png", "/api/events-scanner/device", "/api/events-scanner/admissions", "/api/internal/events-ticket-delivery", "/admin/rewards/events", "/admin/email-templates/events-tickets", "/admin/email-templates/events-tickets/history"];
    for (const path of paths) for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"]) {
      const response = await request.fetch(path, { method, maxRedirects: 0 });
      expect(response.status(), `${method} ${path}`).toBe(404);
      expect(response.headers()["cache-control"]).toContain("no-store");
      expect(response.headers().location).toBeUndefined(); expect(response.headers()["set-cookie"]).toBeUndefined();
    }
    expect(backendCalls).toEqual([]);
  });
  test("all optimizer-prefix variants deny archived image sources while normal images work", async ({ request }) => {
    for (const path of ["/_next/image", "/_next/image/", "/_next/image/anything", "/_next/image-suffix"]) {
      for (const url of ["/events/261715fd-dcdb-4808-a8b9-ef9aa9842c35/hero.png", "/accqui-nightlife.jpg", "https://accqui.com/events/a.png", "https://www.accqui.com/accqui-nightlife.jpg"]) {
        const requestedUrl = `${path}?url=${encodeURIComponent(url)}&w=64&q=75`;
        const response = await request.get(requestedUrl, { maxRedirects: 0 });
        expect(response.headers()["set-cookie"], requestedUrl).toBeUndefined();
        if (path === "/_next/image/" && response.status() === 308) {
          // Next's built-in trailing-slash redirect precedes the archive proxy.
          // It may normalize this one path; the canonical request must still fail.
          const requested = new URL(response.url());
          const canonical = new URL(requested); canonical.pathname = "/_next/image";
          const location = response.headers().location;
          expect(location, requestedUrl).toBeDefined();
          const destination = new URL(location!, requested);
          expect(destination.origin, requestedUrl).toBe(requested.origin);
          expect(destination.pathname, requestedUrl).toBe("/_next/image");
          expect(destination.search, requestedUrl).toBe(requested.search);
          expect(destination.href, requestedUrl).toBe(canonical.href);
          const terminal = await request.get(destination.href, { maxRedirects: 0 });
          const terminalRequest = `${requestedUrl} -> ${destination.href}`;
          expect(terminal.status(), terminalRequest).toBe(404);
          expect(terminal.headers()["cache-control"], terminalRequest).toContain("no-store");
          expect(terminal.headers()["set-cookie"], terminalRequest).toBeUndefined();
          expect(terminal.headers().location, terminalRequest).toBeUndefined();
        } else {
          expect(response.status(), requestedUrl).toBe(404);
          expect(response.headers()["cache-control"], requestedUrl).toContain("no-store");
          expect(response.headers().location, requestedUrl).toBeUndefined();
        }
      }
    }
    expect((await request.get("/icon-32.png")).status(), "/icon-32.png").toBe(200);
    expect((await request.get("/_next/image?url=%2Ficon-32.png&w=64&q=75")).status(), "/_next/image?url=%2Ficon-32.png&w=64&q=75").toBe(200);
    expect(backendCalls, "optimizer requests must not call the archived backend").toEqual([]);
  });
  test("desktop and phone users reach Rewards from the restored renter homepage", async ({ page }) => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 }); await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("Renting in Britain is broken. We're listening first.");
      await expect(page.locator(".play-hero")).toBeVisible(); await expect(page.locator(".rewards-home")).toHaveCount(0);
      const link = page.locator(".cm-footer").getByRole("link", { name: "Rewards", exact: true });
      await link.scrollIntoViewIfNeeded(); await expect(link).toBeVisible(); await expect(link).toHaveAttribute("href", "/rewards");
      await link.click(); await expect(page).toHaveURL(/\/rewards$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Rent paid\.\s*Life opens up\./);
      await expect(page.locator(".rh-policy-note")).toContainText("1,500");
      await expect(page.locator("body")).not.toContainText(/\bEvents\b|booking fee/);
    }
  });
  test("public navigation, policy pages, metadata and sitemap omit active Events promotion", async ({ page, request }) => {
    const publicPages = [
      { path: "/", finalPaths: ["/"], heading: /^Renting in Britain is broken\. We're listening first\.$/ },
      { path: "/rewards", finalPaths: ["/rewards"], heading: /^Rent paid\.\s*Life opens up\.$/ },
      { path: "/partners", finalPaths: ["/partners"], heading: /^Be where renters decide\s*what’s next\.$/ },
      { path: "/rent-rewards", finalPaths: ["/rent-rewards"], heading: /^Rent paid\.\s*Something back\.$/ },
      { path: "/legal", finalPaths: ["/legal"], heading: /^Know where\s*you stand\.$/ },
      { path: "/legal/terms", finalPaths: ["/legal/terms", "/terms"], heading: /^(The Rewards agreement|The deal, in plain English\.)$/ },
      { path: "/legal/privacy", finalPaths: ["/legal/privacy", "/privacy"], heading: /^(Your data, explained|How we handle your data\.)$/ },
      { path: "/heard", finalPaths: ["/heard"], heading: /^What we heard\.$/ },
    ];
    for (const { path, finalPaths, heading } of publicPages) {
      // Navigation follows intentional policy redirects; assert the final page,
      // rather than accepting an empty error page as proof of Events absence.
      const response = await page.goto(path);
      expect(response, `navigation response for ${path}`).not.toBeNull();
      expect(response!.status(), `successful final response for ${path}`).toBe(200);
      expect(finalPaths, `expected final route for ${path}`).toContain(new URL(response!.url()).pathname);
      expect(finalPaths, `rendered final route for ${path}`).toContain(new URL(page.url()).pathname);
      await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName(heading);
      await expect(page.locator('a[href*="/events"], a[href*="/scanner"], a[href*="event-administration"]')).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText(/\bEvents\b|booking fee/);
    }
    expect(await (await request.get("/")).text()).not.toMatch(/Accqui Rent Rewards and Events|event booking fees/);
    // Explicit known-empty CI catalogue; this is not hosted-provider acceptance.
    const beforeSitemapReads = catalogueAudit.requests.length;
    const sitemap = await request.get("/sitemap.xml"); expect(sitemap.status()).toBe(200);
    expect(catalogueAudit.requests.slice(beforeSitemapReads), "successful sitemap must consume the configured public partners fixture").toContain("GET /v1/public/catalogue/partners?limit=50");
    expect(catalogueAudit.unexpected).toEqual([]);
    const xml = await sitemap.text(); expect(xml).toContain("/rewards"); expect(xml).not.toMatch(/<loc>[^<]*\/events/);
    const og = await request.get("/opengraph-image"); expect(og.status()).toBe(200); expect(og.headers()["content-type"]).toContain("image/png");
  });
  test("retirement worker unregisters without deleting scanner cache or local records", async ({ page, request }) => {
    const response = await request.get("/scanner-sw.js"); expect(response.status()).toBe(200); expect(response.headers()["cache-control"]).toContain("no-store");
    const script = await response.text(); expect(script).toContain("self.registration.unregister()"); expect(script).not.toMatch(/caches\.|indexedDB|deleteDatabase/);
    await page.goto("/rewards");
    await page.evaluate(async () => {
      const cache = await caches.open("accqui-scanner-shell-v3"); await cache.put("/archive-ci-sentinel", new Response("preserved"));
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("accqui-scanner", 1); open.onupgradeneeded = () => open.result.createObjectStore("archive-ci-proof"); open.onerror = () => reject(open.error);
        open.onsuccess = () => { const db = open.result; const transaction = db.transaction("archive-ci-proof", "readwrite"); transaction.objectStore("archive-ci-proof").put("preserved", "synthetic-journal"); transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onerror = () => reject(transaction.error); };
      });
      await navigator.serviceWorker.register("/scanner-sw.js", { scope: "/scanner" });
    });
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).filter(registration => registration.scope.endsWith("/scanner")).length)).toBe(0);
    const retained = await page.evaluate(async () => {
      const cached = await (await caches.open("accqui-scanner-shell-v3")).match("/archive-ci-sentinel");
      const journal = await new Promise<unknown>((resolve, reject) => { const open = indexedDB.open("accqui-scanner", 1); open.onerror = () => reject(open.error); open.onsuccess = () => { const db = open.result; const read = db.transaction("archive-ci-proof").objectStore("archive-ci-proof").get("synthetic-journal"); read.onsuccess = () => { db.close(); resolve(read.result); }; read.onerror = () => reject(read.error); }; });
      return { cached: cached ? await cached.text() : null, journal };
    });
    expect(retained).toEqual({ cached: "preserved", journal: "preserved" }); expect(backendCalls).toEqual([]);
  });
});
