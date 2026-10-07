// Synthetic voucher rendering with local assets and mocked identity/mail/repository.
// This is not hosted identity, provider delivery, redemption or mail-client acceptance.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, expect as browserExpect } from "@playwright/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ identity: vi.fn(), vouchers: vi.fn(), send: vi.fn(), status: vi.fn() }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/offers-desk/repository", () => ({ vouchersForEmail: mocks.vouchers, setEmailStatus: mocks.status }));
vi.mock("@/lib/email/resend", () => ({ sendTemplateWithResult: mocks.send }));

import { WonVouchers } from "@/components/rewards/WonVouchers";
import { emailVouchers } from "@/lib/offers-desk/email";
import { buildSampleVars, getTemplate } from "@/lib/email/templates";

const officialEmailUrl = "https://accqui.com/accqui-logo-email-on-white.png";
const person = { id: "11111111-1111-4111-8111-111111111111", fullName: "Synthetic recipient", email: "voucher@example.test", emailConsent: true };
const voucher = {
  id: "22222222-2222-4222-8222-222222222222", code: "ACV-7K3P2Q", partnerId: "synthetic",
  partnerName: "Synthetic partner", offerKey: "synthetic:original-offer", offerTitle: "Original issued benefit",
  validUntil: "2026-10-26", terms: "Original issued terms <unchanged>.", status: "issued" as const,
  emailStatus: "not_sent" as const, issuedAt: "2026-09-29T12:00:00Z",
};
const template = getTemplate("offer-vouchers");
const sample = buildSampleVars(template);
const samplePass = (sample.vouchers as Record<string, unknown>[])[0];
const vars = { ...sample, recipientName: "Synthetic recipient", recipientEmail: person.email,
  portalUrl: "https://rewards.example.test/app", vouchers: [{ ...samplePass, partnerName: "Synthetic partner", offerTitle: "Synthetic benefit", terms: "Synthetic terms for visual review only." }] };
const documentHtml = (body: string, css = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic voucher - local review only</title><style>body{margin:0;font-family:Arial,sans-serif}${css}</style></head><body>${body}</body></html>`;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "false");
  mocks.identity.mockResolvedValue({ ok: true, identity: { verifiedEmail: person.email } });
  mocks.vouchers.mockResolvedValue([voucher]);
  mocks.send.mockResolvedValue({ outcome: "sent" });
});
afterEach(() => vi.unstubAllEnvs());

describe("voucher brand boundaries", () => {
  it("renders issued portal vouchers with the official vector and original content", async () => {
    const html = renderToStaticMarkup(await WonVouchers());
    expect(html).toContain('class="won-pass__brand" src="/accqui-logo.svg" alt="Accqui" width="490" height="154"');
    expect(html).not.toContain("logo-lockup");
    for (const text of [voucher.code, voucher.partnerName, voucher.offerTitle, "Original issued terms &lt;unchanged&gt;.", "26 October 2026", "Ready to use"]) expect(html).toContain(text);
    expect(mocks.vouchers).toHaveBeenCalledExactlyOnceWith(person.email);
  });

  it("keeps the verified-email ownership requirement", async () => {
    mocks.identity.mockResolvedValue({ ok: true, identity: {} });
    expect(await WonVouchers()).toBeNull();
    expect(mocks.vouchers).not.toHaveBeenCalled();
  });

  it("passes existing issued codes/terms and the same durable key to the mocked mail boundary", async () => {
    const original = structuredClone(voucher);
    await expect(emailVouchers(person, [voucher])).resolves.toBe("sent");
    const [key, email, mailVars, options] = mocks.send.mock.calls[0];
    expect(key).toBe("offer-vouchers"); expect(email).toBe(person.email);
    expect(mailVars.vouchers[0]).toMatchObject({ code: voucher.code, partnerName: voucher.partnerName, offerTitle: voucher.offerTitle, terms: voucher.terms });
    expect(options).toMatchObject({ entityType: "offer_recipient", entityId: person.id });
    expect(options.idempotencyKey).toBe("offer-vouchers:11111111-1111-4111-8111-111111111111:0bce16c0a890fb46ccc036e0");
    expect(template.render(mailVars).html).toContain(officialEmailUrl);
    await emailVouchers(person, [voucher]);
    expect(mocks.send.mock.calls[1][3].idempotencyKey).toBe(options.idempotencyKey);
    await emailVouchers(person, [voucher], "synthetic-resend");
    expect(mocks.send.mock.calls[2][3].idempotencyKey).not.toBe(options.idempotencyKey);
    expect(mocks.status).toHaveBeenCalledWith([voucher.id], "sent");
    expect(voucher).toEqual(original);
  });

  it.each([
    { ...person, emailConsent: false },
    { ...person, email: null },
  ])("still skips email without a consenting address: %j", async recipient => {
    await expect(emailVouchers(recipient, [voucher])).resolves.toBe("skipped");
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.status).toHaveBeenCalledExactlyOnceWith([voucher.id], "skipped");
  });
});

describe("offline voucher visual checks", () => {
  it("loads official email/portal artwork at desktop, phone, dark and print sizes", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const assets = new Map([
        [officialEmailUrl, { contentType: "image/png", body: await readFile(resolve("public/accqui-logo-email-on-white.png")) }],
        ["https://accqui.com/partner-logos/uyare.png", { contentType: "image/png", body: await readFile(resolve("public/partner-logos/uyare.png")) }],
        ["https://voucher.example.test/accqui-logo.svg", { contentType: "image/svg+xml", body: await readFile(resolve("public/accqui-logo.svg")) }],
      ]);
      const unexpected: string[] = [];
      const page = await browser.newPage({ serviceWorkers: "block" });
      await page.route("**/*", async route => {
        const asset = assets.get(route.request().url());
        if (asset) await route.fulfill({ status: 200, ...asset });
        else { unexpected.push(route.request().url()); await route.abort(); }
      });
      const output = process.env.VOUCHER_BRAND_PREVIEW_DIR;
      if (output) await mkdir(output, { recursive: true });
      for (const [width, colorScheme] of [[800, "light"], [320, "light"], [390, "light"], [430, "light"], [390, "dark"], [800, "dark"]] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ media: "screen", colorScheme });
        const html = documentHtml(template.render(vars).html);
        await page.setContent(html);
        const brand = page.getByRole("img", { name: "Accqui", exact: true });
        await browserExpect(brand).toHaveCount(2);
        for (const img of await brand.all()) {
          await browserExpect(img).toHaveAttribute("src", officialEmailUrl);
          await browserExpect(img).toBeVisible();
          expect(await img.evaluate((node: HTMLImageElement) => [node.naturalWidth, node.naturalHeight])).toEqual([980, 308]);
          const box = await img.boundingBox();
          expect(Math.abs(box!.width / box!.height - 490 / 154)).toBeLessThan(0.03);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        await browserExpect(page.getByText("ACV-7K3P2Q", { exact: true })).toBeVisible();
        if (output) {
          await page.screenshot({ path: join(output, `email-${width}-${colorScheme}.png`), fullPage: true });
          if (width === 800 && colorScheme === "light") await writeFile(join(output, "email.html"), html);
        }
      }
      await page.setViewportSize({ width: 800, height: 1100 });
      await page.emulateMedia({ media: "print", colorScheme: "light" });
      await browserExpect(page.getByRole("img", { name: "Accqui", exact: true }).last()).toBeVisible();
      // Ordinary 90% printer scaling keeps the complete synthetic email on one A4 page.
      if (output) await page.pdf({ path: join(output, "email-print.pdf"), format: "A4", scale: 0.9, printBackground: true, margin: { top: "10mm", bottom: "10mm", left: "10mm", right: "10mm" } });

      const css = await readFile(resolve("src/components/rewards/won-vouchers.css"), "utf8");
      await page.emulateMedia({ media: "screen", colorScheme: "light" });
      await page.setContent(documentHtml(`<main style="padding:16px">${renderToStaticMarkup(await WonVouchers())}</main>`, css).replace("<head>", '<head><base href="https://voucher.example.test/">'));
      const portalBrand = page.getByRole("img", { name: "Accqui", exact: true });
      await browserExpect(portalBrand).toHaveAttribute("src", "/accqui-logo.svg");
      await browserExpect(portalBrand).toBeVisible();
      expect(await portalBrand.evaluate((node: HTMLImageElement) => [node.naturalWidth, node.naturalHeight])).toEqual([490, 154]);
      for (const width of [320, 390, 430, 800]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        await browserExpect(page.getByText(voucher.terms, { exact: true })).not.toBeVisible();
        const summary = page.getByText("Terms and conditions", { exact: true });
        expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        if (output) {
          await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
          await page.screenshot({ path: join(output, `portal-${width}.png`), fullPage: true });
          await page.locator(".won-pass").screenshot({ path: join(output, `voucher-card-${width}.png`) });
        }
        await summary.focus();
        await page.keyboard.press("Enter");
        await browserExpect(page.getByText(voucher.terms, { exact: true })).toBeVisible();
        await browserExpect(page.getByText(voucher.code, { exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        await page.keyboard.press("Enter");
      }
      mocks.vouchers.mockResolvedValue([{ ...voucher, status: "redeemed" }]);
      await page.setContent(documentHtml(renderToStaticMarkup(await WonVouchers()), css));
      await browserExpect(page.getByText("Used", { exact: true })).toBeVisible();
      await browserExpect(page.getByText("Already used. Kept here for your records.", { exact: true })).toBeVisible();
      await browserExpect(page.getByText("Show staff. Mention Accqui before you pay.", { exact: true })).toHaveCount(0);
      expect(unexpected).toEqual([]);
    } finally { await browser.close(); }
  }, 30_000);
});
