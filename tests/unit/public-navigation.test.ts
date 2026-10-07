import { describe, expect, it } from "vitest";
import { publicProductHref } from "../../src/lib/public-navigation";

describe("public product destinations", () => {
  it("keeps Rewards local but sends Events to the Events origin", () => {
    const env = { ACCQUI_PRODUCT_SURFACE: "rewards" };
    expect(publicProductHref("rewards", "/auth/signin?next=%2Fapp%2Frent", env)).toBe("/auth/signin?next=%2Fapp%2Frent");
    expect(publicProductHref("main", "/events", env)).toBe("https://accqui.com/events");
  });
  it("routes main renter entrypoints to the independent Rewards login", () => {
    expect(publicProductHref("rewards", "/auth/signup?next=/app", {})).toBe("https://rewards.accqui.com/auth/signup?next=/app");
  });
  it("does not assume that the planned Careers domain is connected", () => {
    expect(publicProductHref("careers", "/careers", {})).toBe("/careers");
    expect(publicProductHref("careers", "/careers", { ACCQUI_PRODUCT_SURFACE: "rewards" })).toBe("https://accqui.com/careers");
  });
  it("uses explicitly configured origins and preserves public fragments", () => {
    expect(publicProductHref("careers", "/careers#vacancies", { NEXT_PUBLIC_CAREERS_SITE_URL: "https://careers.example.test/" })).toBe("https://careers.example.test/careers#vacancies");
    expect(publicProductHref("main", "/story", { ACCQUI_PRODUCT_SURFACE: "careers", NEXT_PUBLIC_SITE_URL: "https://main.example.test" })).toBe("https://main.example.test/story");
  });
});
