// Actual React hydration in local Chromium, synthetic aggregates, all external requests blocked.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { chromium, expect as browserExpect, type Browser } from "@playwright/test";
import { rolldown } from "rolldown";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PartnerPerformanceReport } from "@/components/rewards/PartnerPerformanceReport";
import type { PartnerReportResult } from "@/lib/rewards/partner-reports";

const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const otherId = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const ready: PartnerReportResult = {
  state: "ready", hasMoreBusinesses: true,
  businesses: [{ partnerId, label: "Synthetic cafe with a very long business name for a narrow screen" }, { partnerId: otherId, label: "Business 2" }],
  report: {
    partnerId, businessName: "Synthetic cafe with a very long business name for a narrow screen",
    retrievedAt: "2026-10-06T14:25:00.000Z",
    club: { periodStart: "2026-09-06T14:20:30.000Z", periodEnd: "2026-10-06T14:20:30.000Z", activationCount: 2456, honouredCount: 1888, uniqueMembers: 1534, repeatMembers: 674, declaredSpendCount: 1043, spendBands: { under_10: 137, "10_24": 211, "25_49": 307, "50_99": 251, "100_plus": 137 } },
    analytics: { partnerId, days: 30, from: "2026-09-07", to: "2026-10-06", profileViews: 4000, offerViews: 2000, reservations: 40, redemptions: 30, daily: [{ day: "2026-10-06", profileViews: 4000, offerViews: 2000, reservations: 40, redemptions: 30 }] },
  },
};
let browser: Browser;
let screenshotDirectory: string | undefined;
let script: string;
let css: string;
const render = (result: PartnerReportResult) => renderToStaticMarkup(createElement(PartnerPerformanceReport, { result }));

beforeAll(async () => {
  const bundle = await rolldown({
    input: "\0performance-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    plugins: [{ name: "isolated-performance-fixture",
      resolveId(id) {
        if (id === "\0performance-entry" || id === "next/link") return id.startsWith("\0") ? id : `\0${id}`;
        if (id === "@/components/ui/Logo") return resolve("src/components/ui/Logo.tsx");
      },
      load(id) {
        if (id === "\0next/link") return 'import React from "react"; export default function Link(props) { return React.createElement("a",props); }';
        if (id === "\0performance-entry") return `
          import React from "react";
          import {hydrateRoot} from "react-dom/client";
          import {PartnerPerformanceReport} from ${JSON.stringify(resolve("src/components/rewards/PartnerPerformanceReport.tsx"))};
          window.printCalls=0;
          window.print=()=>{window.printCalls++};
          hydrateRoot(document.getElementById("fixture"),React.createElement(PartnerPerformanceReport,{result:window.fixtureResult}));
        `;
      },
    }],
  });
  try { script = (await bundle.generate({ format: "iife" })).output[0].code; } finally { await bundle.close(); }
  css = (await Promise.all([
    "src/app/designs/rewards.css", "src/app/designs/rewards-home.css",
    "src/app/partners/portal/reports/performance/partner-performance-report.css",
  ].map(path => readFile(resolve(path), "utf8")))).join("\n");
  browser = await chromium.launch({ headless: true });
  screenshotDirectory = await mkdtemp(join(tmpdir(), "accqui-partner-performance-"));
});
afterAll(async () => {
  try { await browser?.close(); }
  finally { if (screenshotDirectory) await rm(screenshotDirectory, { recursive: true, force: true }); }
});

describe("partner report responsive, keyboard and print surface", () => {
  it.each(["disabled", "forbidden", "unavailable", "invalid"] as const)("renders honest %s without figures or download controls", state => {
    const html = render({ state });
    expect(html).toContain("No figures have been estimated"); expect(html).toContain('role="status"');
    expect(html).not.toMatch(/Download CSV|Print report|pr-metrics|<table|<form/);
  });
  it("labels evidence, source periods and empty data without claims of sales", () => {
    expect(render(ready)).toContain("Optional spending reports");
    expect(render(ready)).toContain("not verified sales, revenue or savings");
    expect(render(ready)).toContain("first recorded Accqui activation does not establish a first-time customer");
    expect(render(ready)).toContain("not a source snapshot timestamp");
    expect(render(ready)).toContain("first page of active business assignments");
    const empty = structuredClone(ready);
    if (empty.state !== "ready") throw new Error("Expected fixture");
    empty.report.club = { ...empty.report.club, activationCount: 0, honouredCount: 0, uniqueMembers: 0, repeatMembers: 0, declaredSpendCount: 0,
      spendBands: { under_10: 0, "10_24": 0, "25_49": 0, "50_99": 0, "100_plus": 0 } };
    empty.report.analytics.daily = [];
    expect(render(empty)).toContain("No activations were recorded in this source period");
    expect(render(empty)).toContain("No daily rows were returned by the source");
  });
  it.each([320, 390, 768, 1440])("fits the existing shell and exposes keyboard controls at %ipx", async width => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "America/Los_Angeles", serviceWorkers: "block" });
    context.setDefaultTimeout(3_000);
    try {
      const page = await context.newPage();
      const requests: string[] = [];
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", route => { requests.push(route.request().url()); return route.abort(); });
      await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Synthetic report fixture</title><style>body{margin:0}${css}</style></head><body><div class="partner-portal partner-portal--accqui"><header class="partner-portal__top">Synthetic shell</header><div class="partner-portal__body"><nav class="partner-portal__nav" aria-label="Partner portal"><a href="/partners/portal">Overview</a></nav><main class="partner-portal__content"><div id="fixture">${renderToString(createElement(PartnerPerformanceReport, { result: ready }))}</div></main></div></div></body></html>`, { waitUntil: "domcontentloaded" });
      await page.evaluate(result => { Object.assign(window, { fixtureResult: result }); }, ready);
      await page.addScriptTag({ content: script });
      await browserExpect(page.getByRole("button", { name: "Print report", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Print report", exact: true }).click();
      expect(await page.evaluate(() => (window as unknown as { printCalls: number }).printCalls)).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      const download = page.getByRole("button", { name: "Download CSV", exact: true });
      expect(await download.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await download.focus(); await page.keyboard.press("Tab");
      await browserExpect(page.getByRole("button", { name: "Print report", exact: true })).toBeFocused();
      expect(await page.getByRole("button", { name: "Print report", exact: true }).evaluate(element => getComputedStyle(element).outlineStyle)).toBe("solid");
      expect(await page.locator('form[method="post"]').getAttribute("action")).toBe("/partners/portal/reports/performance/download");
      expect(await page.getByLabel("Discovery period", { exact: true }).inputValue()).toBe("30");
      expect(await page.getByLabel("Business", { exact: true }).inputValue()).toBe(partnerId);
      await page.getByLabel("Discovery period", { exact: true }).selectOption("7");
      // Filter edits never alter the export's currently displayed source period before submit/reload.
      expect(await page.locator('form[method="post"] input[name="days"]').inputValue()).toBe("30");
      expect(await page.locator("time").first().textContent()).toContain("14:25:00 UTC");
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await page.locator(".pr-panel").first().evaluate(element => getComputedStyle(element).animationName)).toBe("none");
      expect(errors).toEqual([]);
      if (width === 390) {
        if (!screenshotDirectory) throw new Error("Synthetic screenshot directory was not initialised");
        await page.screenshot({ path: join(screenshotDirectory, "synthetic-390.png"), fullPage: true });
      }
      expect(requests.every(url => url.endsWith("/accqui-logo.svg"))).toBe(true);
    } finally { await context.close(); }
  });
  it("prints the official logo, source dates and full table, hides shell/download controls", async () => {
    const context = await browser.newContext({ viewport: { width: 900, height: 1000 }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await page.route("**/*", route => route.abort());
      await page.setContent(`<html lang="en"><head><style>${css}</style></head><body><div class="partner-portal partner-portal--accqui"><header class="partner-portal__top">Shell</header><div class="partner-portal__body"><nav class="partner-portal__nav">Navigation</nav><main class="partner-portal__content">${render(ready)}</main></div></div></body></html>`);
      await page.emulateMedia({ media: "print" });
      await browserExpect(page.locator(".pr-print-brand")).toBeVisible();
      expect(await page.locator(".pr-print-brand img").getAttribute("src")).toBe("/accqui-logo.svg");
      await browserExpect(page.locator(".partner-portal__top")).toBeHidden(); await browserExpect(page.locator(".partner-portal__nav")).toBeHidden();
      await browserExpect(page.getByRole("button", { name: "Download CSV" })).toBeHidden(); await browserExpect(page.locator(".pr-filters")).toBeHidden();
      await browserExpect(page.getByRole("table")).toBeVisible();
      expect(await page.locator(".pr-table-wrap").evaluate(element => getComputedStyle(element).overflowX)).toBe("visible");
      expect(await page.locator("thead").evaluate(element => getComputedStyle(element).display)).toBe("table-header-group");
      expect(await page.locator(".pr-period").allTextContents()).toEqual([
        "6 Sept 2026, 14:20:30 UTC to 6 Oct 2026, 14:20:30 UTC", "2026-09-07 through 2026-10-06",
      ]);
    } finally { await context.close(); }
  });
});
