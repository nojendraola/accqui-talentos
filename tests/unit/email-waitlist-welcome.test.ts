import { describe, expect, it } from "vitest";
import { EMAIL_TEMPLATES, buildSampleVars } from "@/lib/email/templates";

const tpl = EMAIL_TEMPLATES["waitlist-welcome"];

describe("waitlist-welcome template", () => {
  it("leads with the rent-rewards message in both formats", () => {
    const out = tpl.render({ firstName: "Priya", giveaway: false });
    expect(out.subject).toBe("You're on the Accqui waitlist");
    for (const body of [out.text, out.html]) {
      expect(body).toMatch(/who pays you back\?/i);
      expect(body).toContain("Accqui does.");
      expect(body).toContain("Same rent. More back.");
      expect(body).toContain("Hi Priya,");
    }
  });

  it("adds the two entry steps for a giveaway entrant and names their handle", () => {
    const out = tpl.render({
      giveaway: true,
      instagramHandle: "priya.rents",
      instagramAccount: "@accqui.ai",
      instagramUrl: "https://instagram.com/accqui.ai",
    });
    expect(out.subject).toContain("in the draw");
    expect(out.text).toContain("@priya.rents");
    expect(out.text).toContain("Follow @accqui.ai");
    expect(out.text).toContain("Tag 2 people");
    expect(out.text).toContain("pending");
    expect(out.html).toContain("Open Instagram");
    expect(out.html).not.toContain("Enter the giveaway");
  });

  it("points an email-only signup at the giveaway instead", () => {
    const out = tpl.render({ giveaway: false, waitlistUrl: "https://accqui.com/waitlist" });
    expect(out.text).toContain("https://accqui.com/waitlist");
    expect(out.html).toContain("Enter the giveaway");
    expect(out.html).not.toContain("Open Instagram");
    expect(out.text).toContain("Hi,");
  });

  it("escapes a hostile handle in the HTML", () => {
    const out = tpl.render({ giveaway: true, instagramHandle: '<img src=x onerror=alert(1)>' });
    expect(out.html).not.toContain("<img src=x");
    expect(out.html).toContain("&lt;img");
  });

  it("renders from its own sample variables for the admin preview", () => {
    const out = tpl.render(buildSampleVars(tpl));
    expect(out.html).toContain("@priya.rents");
  });
});
