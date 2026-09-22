// The "can this phone reopen the scanner offline" check reads the cache the
// service worker writes. The worker is a static public file and cannot import
// this module, so the two copies of the cache name, page key and asset rule are
// compared here. Browser behaviour itself is covered by the connected e2e specs.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SHELL_ASSET_PATTERN, SHELL_CACHE, SHELL_PAGE, referencedAssets } from "@/lib/events/scanner/offline-shell";

const worker = readFileSync(join(process.cwd(), "public/scanner-sw.js"), "utf8");

describe("offline shell check matches the scanner service worker", () => {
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
