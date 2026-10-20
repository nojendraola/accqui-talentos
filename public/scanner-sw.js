// Retirement worker for the archived website scanner. No admission data is deleted.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    await self.registration.unregister();
    for (const client of await self.clients.matchAll({ type: "window" })) {
      const url = new URL(client.url);
      if (url.pathname === "/scanner" || url.pathname.startsWith("/scanner/")) {
        await client.navigate("/scanner");
      }
    }
  })());
});
self.addEventListener("fetch", (event) => {
  const path = new URL(event.request.url).pathname;
  if (path === "/scanner" || path.startsWith("/scanner/") || path.startsWith("/api/events-scanner/")) {
    event.respondWith(Promise.resolve(new Response("Not found", {
      status: 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" },
    })));
  }
});
