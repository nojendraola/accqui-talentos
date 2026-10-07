import { test, expect } from "@playwright/test";

// Run with design preview disabled. These checks exercise the real Next.js
// request boundary without credentials, database mutations or financial writes.
for (const [path, destination] of [
  ["/app", "/auth/signin?next=/app"],
  ["/app/rewards", "/auth/signin?next=/app/rewards"],
  ["/partners/portal", "/auth/signin?next=/partners/portal"],
  ["/partners/portal/settlement", "/auth/signin?next=/partners/portal/settlement"],
  ["/admin/rewards", "/auth/signin?next=/admin/rewards"],
]) {
  test(`signed-out Rewards access redirects: ${path}`, async ({ request, baseURL }) => {
    // Match the navigation budget: a cold dev server compiles protected routes
    // before answering. The redirect and destination assertions remain exact.
    const response = await request.get(path, { maxRedirects: 0, timeout: 30_000 });
    expect(response.status()).toBe(307);
    const target = new URL(response.headers().location, baseURL);
    const expected = new URL(destination, baseURL);
    expect(target.origin).toBe(expected.origin);
    expect(target.username).toBe("");
    expect(target.password).toBe("");
    expect(target.pathname).toBe(expected.pathname);
    expect([...target.searchParams]).toEqual([...expected.searchParams]);
    expect(target.hash).toBe("");
    // Check actual protected shell markers, not paths carried in redirect hints.
    const body = await response.text();
    expect(body).not.toContain("rw-shell");
    expect(body).not.toContain("data-rewards-shell");
    expect(body).not.toContain("partner-portal__content");
  });
}

test("public partner page retains its sign-in destination", async ({ page }) => {
  await page.goto("/partners");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Be where renters decide what’s next.",
  );
  await expect(page.getByRole("link", { name: "Partner sign in" })).toHaveAttribute(
    "href", "https://rewards.accqui.com/auth/signin?next=/partners/portal",
  );
  await expect(page.getByRole("link", { name: "Open partner portal" })).toHaveAttribute(
    "href", "/partners/portal",
  );
});

test("patched image optimizer serves a local asset as AVIF", async ({ request }) => {
  const response = await request.get("/_next/image?url=%2Ficon-512.png&w=256&q=75", {
    headers: { Accept: "image/avif" },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/avif");
  expect((await response.body()).length).toBeGreaterThan(0);
});
