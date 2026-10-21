// Retained pure offline-shell helpers are checked against the explicitly archived
// original worker. The served retirement worker has a separate current contract below.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SHELL_ASSET_PATTERN, SHELL_CACHE, SHELL_PAGE, referencedAssets } from "@/lib/events/scanner/offline-shell";

const worker = readFileSync(join(process.cwd(), "docs/archive/events-website/scanner-sw.js"), "utf8");

describe("retained offline shell helper matches the archived worker", () => {
  it("uses the same cache name and page key", () => {
    expect(worker).toContain(`const CACHE = "${SHELL_CACHE}";`);
    expect(worker).toContain(`const PAGE_KEY = "${SHELL_PAGE}";`);
  });

  it("uses the same asset pattern", () => {
    expect(worker).toContain(`html.matchAll(${SHELL_ASSET_PATTERN.toString()})`);
  });

  it("answers the page's request to save a copy", () => {
    expect(worker).toContain('event.data?.type !== "cache-scanner-page"');
  });
});

describe("referencedAssets", () => {
  it("finds each static asset once, including encoded names, and decodes &amp;", () => {
    const html = `<link href="/_next/static/chunks/a.css"/><script src="/_next/static/chunks/%5Bturbopack%5D_b.js"></script>
      <script src="/_next/static/chunks/a.css"></script><script>self.__next_f.push([1,"/_next/static/chunks/c.js?x=1&amp;y=2"])</script>
      <img src="/_next/image?url=%2Fx.png"/>`;
    expect(referencedAssets(html)).toEqual([
      "/_next/static/chunks/a.css",
      "/_next/static/chunks/%5Bturbopack%5D_b.js",
      "/_next/static/chunks/c.js?x=1&y=2",
    ]);
  });

  it("returns nothing for a page without static assets", () => {
    expect(referencedAssets("<html><body>offline</body></html>")).toEqual([]);
  });
});

it("served retirement worker unregisters without erasing scanner records", () => {
  const retirement = readFileSync(join(process.cwd(), "public/scanner-sw.js"), "utf8");
  expect(retirement).toContain("self.registration.unregister()"); expect(retirement).toContain("status: 404");
  expect(retirement).not.toMatch(/caches\.|indexedDB|deleteDatabase|\.delete\(/);
});
