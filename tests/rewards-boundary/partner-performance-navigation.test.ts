// Parent integration seam. Synthetic identity/navigation, not hosted login proof.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ identity: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, usePathname: () => "/partners/portal/reports/performance", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "synthetic-archivo" }) }));
vi.mock("next/link", () => ({ default: "a" }));
import Layout from "@/app/partners/portal/layout";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "false");
  vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "false");
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", "false");
  mocks.identity.mockResolvedValue({ ok: true });
  mocks.redirect.mockImplementation((path: string) => { throw new Error(`REDIRECT:${path}`); });
});
afterEach(() => vi.unstubAllEnvs());

const html = async () => renderToStaticMarkup(await Layout({ children: createElement("p", null, "Synthetic workspace") }));

it.each([undefined, "false", "TRUE", "true ", "true"])("connects optional business loyalty only for exact true: %s", async flag => {
  vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", flag);
  const output=await html();
  if(flag === "true") expect(output).toContain('href="/partners/portal/loyalty"');
  else expect(output).not.toContain('href="/partners/portal/loyalty"');
  expect(output).toContain('href="/partners/portal/offers"');
});

it.each([undefined, "false", "TRUE", "1", "true "])("does not advertise paused reports for %s", async flag => {
  vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", flag);
  expect(await html()).not.toContain("/partners/portal/reports/performance");
});
it("requires both report and existing Club gates", async () => {
  vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "true");
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "false");
  expect(await html()).not.toContain("/partners/portal/reports/performance");
});
it("connects the report with active navigation while preserving existing destinations", async () => {
  vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "true");
  const output = await html();
  expect(output).toContain('href="/partners/portal/reports/performance" aria-current="page"');
  for (const destination of ["business", "offers", "locations", "validate", "support"]) {
    expect(output).toContain(`href="/partners/portal/${destination}"`);
  }
  expect(output).toContain("/accqui-logo.svg");
  expect(output).toContain('action="/auth/signout"');
});
it("does not bypass the existing partner login for the new report", async () => {
  vi.stubEnv("REWARDS_PARTNER_REPORTS_ENABLED", "true");
  mocks.identity.mockResolvedValue({ ok: false });
  await expect(html()).rejects.toThrow("REDIRECT:/auth/signin?next=/partners/portal");
});
