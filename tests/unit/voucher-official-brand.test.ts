import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildSampleVars, EMAIL_TEMPLATES, getTemplate } from "@/lib/email/templates";

const officialEmailUrl = "https://accqui.com/accqui-logo-email-on-white.png";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// The application's small ambient sharp declaration omits these test-only APIs.
interface RasterPipeline {
  flatten(options: { background: string }): RasterPipeline;
  raw(): RasterPipeline;
  toBuffer(): Promise<Buffer>;
}
const raster = sharp as unknown as (input: Buffer, options?: { density: number }) => RasterPipeline;

describe("official voucher artwork", () => {
  const template = getTemplate("offer-vouchers");
  const sample = buildSampleVars(template);

  it("uses the same official PNG in the email header and every boarding pass", () => {
    const passes = sample.vouchers as Record<string, unknown>[];
    const { html } = template.render({ ...sample, vouchers: [passes[0], { ...passes[0], code: "ACV-8L4R3S" }] });
    expect(html.match(new RegExp(`<img src="${officialEmailUrl.replaceAll(".", "\\.")}" alt="Accqui"`, "g"))).toHaveLength(3);
    expect(html.match(/alt="Accqui" width="112" height="35"/g)).toHaveLength(2);
    expect(html).not.toMatch(/logo-lockup-ink|logo-wide|<svg|>Accqui<\/td>/);
    expect(html).toContain('src="https://accqui.com/partner-logos/uyare.png"');
  });

  it("preserves the original subject, plain text and voucher terms in the simpler layout", () => {
    const rendered = template.render(sample);
    const voucher = (sample.vouchers as Record<string, string>[])[0];
    expect(rendered.subject).toBe("You've won: 25% off at UYARE");
    expect(rendered.text).toBe([
      "Hi Ola,", "", "Here is the Accqui voucher you won.", "",
      `${voucher.partnerName}: ${voucher.offerTitle}`,
      `  Voucher no. ${voucher.code} · valid until ${voucher.validUntil}`,
      `  When: ${voucher.when}`, `  Conditions: ${voucher.conditions}`,
      `  Where: ${voucher.where}`, `  Terms: ${voucher.terms}`, "",
      "Present this pass, on paper or in this email, and mention Accqui before you pay.", "",
      "Your vouchers are also in your Rent Rewards portal. Sign in or join free at https://accqui.com/app with ola@example.com to see them.", "",
      "We keep your details for 12 months from the day you gave them to us.",
      "Questions about a voucher? Email support@accqui.com.", "", "The Accqui team",
    ].join("\n"));
    for (const value of [voucher.partnerName, voucher.offerTitle, voucher.code, voucher.validUntil, voucher.when, voucher.conditions, voucher.where, voucher.terms]) expect(rendered.html).toContain(value);
    expect(rendered.html).toContain("View my vouchers");
    expect(rendered.html).not.toMatch(/BOARDING PASS|FIRST CLASS|PARTNER BRAND|<details|<script/);
  });

  it("preserves all 24 other email templates byte for byte", () => {
    const rendered = Object.entries(EMAIL_TEMPLATES)
      .filter(([key]) => key !== "offer-vouchers")
      .map(([key, entry]) => [key, entry.render(buildSampleVars(entry))]);
    expect(rendered).toHaveLength(24);
    // c67b715's sample renderings, including Careers and Events.
    expect(hash(rendered)).toBe("4140e396f8183193944a6576d432b90c9acedd6df10924e2d2f77224fb44c957");
  });

  it("ships an opaque, exact raster of the supplied vector, without a second A", async () => {
    const vector = await readFile(resolve("public/accqui-logo.svg"));
    const png = await readFile(resolve("public/accqui-logo-email-on-white.png"));
    const metadata = await sharp(png).metadata();
    expect(metadata).toMatchObject({ format: "png", width: 980, height: 308, hasAlpha: false });
    const actual = await raster(png).raw().toBuffer();
    const expected = await raster(vector, { density: 144 }).flatten({ background: "#ffffff" }).raw().toBuffer();
    expect(actual.equals(expected)).toBe(true);
  });
});
