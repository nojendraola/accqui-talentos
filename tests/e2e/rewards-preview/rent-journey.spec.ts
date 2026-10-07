import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";

// Browser journey for the renter rent-evidence flow. The preview server has no
// real session, so the upload route is intercepted here: this proves the UI
// contract (validation, progress, one-award retry semantics, result states,
// focus and layout), not the live verification service.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function fieldValue(body: string, name: string): string | undefined {
  const match = new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body);
  return match?.[1];
}

async function fillValidForm(page: Page) {
  await page.getByText("Letting agency", { exact: true }).click();
  await page.getByText("I paid it", { exact: true }).click();
  await page.getByLabel("Rent month").fill("2026-09");
  await page.getByLabel("Payment date").fill("2026-09-01");
  await page.getByLabel("Amount paid").fill("725.50");
  await page.getByLabel("Recipient name").fill("Northside Lettings");
  await page.locator('input[type="file"]').setInputFiles({ name: "rent.png", mimeType: "image/png", buffer: PNG });
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-22T10:00:00Z"));
});

test("explains the journey and shows limits before upload", async ({ page }) => {
  await page.goto("/app/rent");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Earn points for paying rent.");
  await expect(page.getByText("JPG, PNG or PDF, up to 8 MB.", { exact: false })).toBeVisible();
  await expect(page.getByText("Businesses never see it", { exact: false })).toBeVisible();
  const upload = page.locator(".rewards-rent-upload");
  await expect(upload.getByText("1 point for each whole £1", { exact: false })).toBeVisible();
  await expect(upload.getByText("1,500 points per rent month", { exact: false })).toBeVisible();
  const accessibility = await new AxeBuilder({ page }).include(".rewards-rent-upload").analyze();
  expect(accessibility.violations).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("validates every field in the browser without uploading", async ({ page }) => {
  let uploads = 0;
  await page.route("**/api/rewards/rent-evidence", (route) => { uploads += 1; return route.abort(); });
  await page.goto("/app/rent");
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  const summary = page.getByRole("alert").filter({ hasText: "Check these details" });
  await expect(summary).toBeFocused();
  await expect(summary.getByRole("listitem")).toHaveCount(7);
  await page.getByLabel("Recipient name").fill("学生公寓");
  await expect(page.getByLabel("Recipient name")).toHaveValue("学生公寓");
  expect(uploads).toBe(0);
});

test("uploads once and makes the amount-based award immediately spendable", async ({ page }) => {
  const requests: Request[] = [];
  await page.route("**/api/rewards/rent-evidence", async (route) => {
    requests.push(route.request());
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, result: { id: "550e8400-e29b-41d4-a716-446655440000", tenancyMonth: "2026-09", status: "verified", pointsAwarded: 725, pointsState: "confirmed", createdAt: "2026-09-22T10:00:00Z", label: "Evidence accepted", detail: "Evidence accepted. Your 725 points are ready to spend." } }) });
  });
  await page.goto("/app/rent");
  await fillValidForm(page);
  const submit = page.getByRole("button", { name: "Submit rent evidence" });
  await submit.click();
  await expect(page.getByRole("button", { name: "Checking…" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: /Uploading securely|Checking your document/ })).toBeVisible();
  const heading = page.getByRole("heading", { name: "725 points confirmed" });
  await expect(heading).toBeFocused();
  await expect(page.getByText("Evidence accepted. Your 725 points are ready to spend.", { exact: true })).toBeVisible();
  await expect(page.getByText("These points are confirmed and ready to spend with participating local businesses.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Use your points" })).toHaveAttribute("href", "/app/rewards");
  expect(requests).toHaveLength(1);
  const request = requests[0];
  expect(request.headers()["x-accqui-rewards"]).toBe("1");
  const body = request.postData() ?? "";
  expect(fieldValue(body, "recipientType")).toBe("letting_agency");
  expect(fieldValue(body, "amountPounds")).toBe("725.50");
  expect(fieldValue(body, "idempotencyKey")).toMatch(/^[0-9a-f-]{36}$/);
});

test("still explains legacy pending awards without making them spendable", async ({ page }) => {
  await page.route("**/api/rewards/rent-evidence", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, result: { id: "550e8400-e29b-41d4-a716-446655440009", tenancyMonth: "2026-08", status: "verified", pointsAwarded: 725, pointsState: "pending", createdAt: "2026-09-01T10:00:00Z", label: "Evidence accepted", detail: "This earlier award is still pending." } }) }));
  await page.goto("/app/rent");
  await fillValidForm(page);
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  await expect(page.getByRole("heading", { name: "725 points pending" })).toBeFocused();
  await expect(page.getByText("This earlier award is still pending.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Use your points" })).toHaveCount(0);
});

test("retries a dropped upload with the same idempotency key and keeps the form", async ({ page }) => {
  const keys: (string | undefined)[] = [];
  let attempt = 0;
  await page.route("**/api/rewards/rent-evidence", async (route) => {
    keys.push(fieldValue(route.request().postData() ?? "", "idempotencyKey"));
    attempt += 1;
    if (attempt === 1) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, code: "unavailable", message: "We could not reach the verification service. Nothing has been charged or lost. Try again in a moment." }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, result: { id: "550e8400-e29b-41d4-a716-446655440000", tenancyMonth: "2026-09", status: "duplicate", pointsAwarded: 0, createdAt: "2026-09-22T10:00:00Z", label: "Already submitted", detail: "This exact document has already been submitted, so no additional points were issued." } }) });
  });
  await page.goto("/app/rent");
  await fillValidForm(page);
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  await expect(page.getByRole("heading", { name: "We couldn’t finish the check" })).toBeFocused();
  await expect(page.getByLabel("Recipient name")).toHaveValue("Northside Lettings");
  await expect(page.getByLabel("Amount paid")).toHaveValue("725.50");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Already submitted" })).toBeVisible();
  await expect(page.getByText("no additional points were issued")).toBeVisible();
  await expect(page.getByText("points confirmed")).toHaveCount(0);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test("changing a detail after a failure issues a new idempotency key", async ({ page }) => {
  const keys: (string | undefined)[] = [];
  await page.route("**/api/rewards/rent-evidence", async (route) => {
    keys.push(fieldValue(route.request().postData() ?? "", "idempotencyKey"));
    return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, code: "unavailable", message: "Try again." }) });
  });
  await page.goto("/app/rent");
  await fillValidForm(page);
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  await expect(page.getByRole("heading", { name: "We couldn’t finish the check" })).toBeVisible();
  await page.getByLabel("Amount paid").fill("730.00");
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  await expect.poll(() => keys.length).toBe(2);
  expect(keys[0]).not.toBe(keys[1]);
});

test("shows server field errors and a sign-in recovery path", async ({ page }) => {
  await page.route("**/api/rewards/rent-evidence", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ ok: false, code: "authentication", message: "Your session has ended. Sign in again, then resubmit." }) }));
  await page.goto("/app/rent");
  await fillValidForm(page);
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  await expect(page.getByText("Your session has ended.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/auth/signin?reauth=1&next=/app/rent");
});

test("offers a clearer-document path when more information is needed", async ({ page }) => {
  await page.route("**/api/rewards/rent-evidence", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, result: { id: "550e8400-e29b-41d4-a716-446655440001", tenancyMonth: "2026-09", status: "more_information_required", pointsAwarded: 0, createdAt: "2026-09-22T10:00:00Z", label: "Needs clearer evidence", detail: "We could not clearly read who received the rent. Upload evidence that shows the recipient name." } }) }));
  await page.goto("/app/rent");
  await fillValidForm(page);
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  await expect(page.getByRole("heading", { name: "Needs clearer evidence" })).toBeVisible();
  await page.getByRole("button", { name: "Try with a clearer document" }).click();
  await expect(page.getByLabel("Recipient name")).toHaveValue("Northside Lettings");
  await expect(page.locator('input[type="file"]')).toHaveValue("");
});

test("keeps processing points unavailable until a confirmed result", async ({ page }) => {
  await page.route("**/api/rewards/rent-evidence", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, result: { id: "550e8400-e29b-41d4-a716-446655440002", tenancyMonth: "2026-09", status: "processing", pointsAwarded: 0, createdAt: "2026-09-22T10:00:00Z", label: "Checks in progress", detail: "We are checking your evidence. Any points will stay unavailable until the result is confirmed." } }) }));
  await page.goto("/app/rent");
  await fillValidForm(page);
  await page.getByRole("button", { name: "Submit rent evidence" }).click();
  await expect(page.getByRole("heading", { name: "Your evidence is being checked" })).toBeFocused();
  await expect(page.getByText("Points are not spendable while checks are in progress", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Use your points" })).toHaveCount(0);
});
