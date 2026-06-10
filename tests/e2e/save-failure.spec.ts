// Sprint 2.1 regression — saveDraft failure must be LOUD, never silent.
//
// Strategy: abort every server-action POST to /join/apply at the network
// layer (≈ hard offline for persistence while the page itself stays up),
// type a name, and assert the failure surfaces everywhere it must:
//   1. the SaveDot flips to "Save failed"
//   2. the persistent banner with the Try-again affordance renders
//
// Deliberately NO recovery leg here: recovery would write a real draft row
// (CI runs against placeholder Supabase env where that's impossible anyway).
// Recovery is covered by code-path review + manual verification; this spec
// pins the part that history shows can regress silently.

import { test, expect } from "@playwright/test";

test.describe("Apply flow — saveDraft failure surfacing", () => {
  test("aborted saves show 'Save failed' and the retry banner", async ({
    page,
  }) => {
    // Server actions POST back to the page's own URL. Abort them all —
    // navigation GETs continue untouched.
    await page.route("**/join/apply", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );

    await page.goto("/join/apply");
    await page.waitForSelector(".play-flow__heading");

    // saveDraft fires only once BOTH name and email exist (persistBasics
    // guard) — so walk to the email screen and type one.
    await page.getByLabel(/full name/i).fill("E2E Probe — aborted save");
    await page.getByRole("button", { name: /continue/i }).click();
    await page
      .getByPlaceholder("you@example.com")
      .fill("e2e-aborted-save@example.com");

    // Both failure surfaces must appear without any user navigation.
    await expect(page.getByText("Save failed")).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByText(/couldn't save your progress/i),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /try again/i }),
    ).toBeVisible();
  });
});
