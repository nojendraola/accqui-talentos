import { expect, test, type Locator } from "@playwright/test";

async function expectRendererReady(scene: Locator, state: "animated" | "static") {
  // CI traces show the real renderer reaching static after 13–24 seconds of
  // startup, beyond the default 5s assertion budget. Wait for that prerequisite,
  // not an arbitrary delay; subsequent motion assertions retain their budget.
  await expect(scene).toHaveAttribute("data-render-state", state, { timeout: 30_000 });
  await expect(scene.locator("canvas")).toHaveCount(1);
}

test("ticket illustration responds to keyboard without changing the booking fee", async ({
  page,
}) => {
  await page.goto("/");
  const toggle = page.getByRole("switch", {
    name: "Apply 1,000 example points",
  });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".rh-demo-ticket__total")).toContainText("£19.00");
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".rh-demo-ticket__total")).toContainText("£24.00");
  await expect(page.locator(".rh-zero")).toHaveText("£0.00");
  await page.keyboard.press("Space");
  await expect(page.locator(".rh-demo-ticket__total")).toContainText("£19.00");
  await expect(page.locator(".rh-ticket-demo__disclaimer")).toContainText(
    "not an event for sale",
  );
});

test("motion can be paused and the 3D renderer stops", async ({ page }) => {
  await page.goto("/");
  const scene = page.locator(".rh-world");
  // The server initially shows the HTML fallback while the engine imports.
  // A static 3D state is meaningful only after a renderer has actually started.
  await expectRendererReady(scene, "animated");
  await page.getByRole("button", { name: "Pause page animations" }).click();
  await expect(page.locator(".rewards-home")).toHaveAttribute(
    "data-motion",
    "paused",
  );
  await expect(page.locator(".rh-world")).toHaveAttribute(
    "data-render-state",
    "static",
  );
  await page.getByRole("button", { name: "Resume page animations" }).click();
  await expect(page.locator(".rewards-home")).toHaveAttribute(
    "data-motion",
    "playing",
  );
  await expect(scene).toHaveAttribute("data-render-state", "animated");
});

test("reduced motion disables decorative movement and leaves content visible", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expectRendererReady(page.locator(".rh-world"), "static");
  await expect(
    page.getByRole("button", { name: "Pause page animations" }),
  ).toBeHidden();
  await expect(
    page.getByRole("heading", {
      name: /Your rent\.\s*Your rewards\.\s*Your business\./,
    }),
  ).toBeVisible();
});

test("mobile navigation closes with Escape and after a route selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Open navigation" });
  await menu.click();
  await expect(page.locator("#rh-mobile-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#rh-mobile-menu")).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await page
    .locator("#rh-mobile-menu")
    .getByRole("link", { name: "Events · £0 booking fee" })
    .click();
  await expect(page.locator("#rh-mobile-menu")).toHaveCount(0);
  // Cold Next dev compilation exceeded the 5s assertion budget in the trace.
  // Use the configured navigation budget for readiness, keeping the immediate
  // menu checks above and the exact destination assertion below unchanged.
  await page.waitForURL(/\/events$/);
  await expect(page).toHaveURL(/\/events$/);
});

test("mobile hero keeps its copy, navigation and 3D scene inside the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const layout = await page.evaluate(() => {
    const heading = document.querySelector(".rh-hero h1")!.getBoundingClientRect();
    const menu = document.querySelector(".rh-menu-toggle")!.getBoundingClientRect();
    const world = document.querySelector(".rh-world")!.getBoundingClientRect();
    return {
      viewport: window.innerWidth,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      headingLeft: heading.left,
      headingRight: heading.right,
      menuLeft: menu.left,
      menuRight: menu.right,
      worldHeight: world.height,
    };
  });
  expect(layout.overflow).toBe(0);
  expect(layout.headingLeft).toBeGreaterThanOrEqual(0);
  expect(layout.headingRight).toBeLessThanOrEqual(layout.viewport);
  expect(layout.menuLeft).toBeGreaterThanOrEqual(0);
  expect(layout.menuRight).toBeLessThanOrEqual(layout.viewport);
  expect(layout.worldHeight).toBeGreaterThanOrEqual(740);
  // The scene is server-rendered as "fallback" (a card) and switches to
  // "animated", or "static" for reduced motion or a hidden tab, once WebGL is
  // ready. The engine starts in one long synchronous task, and Playwright's
  // page commands queue behind page tasks, so two separate reads can straddle
  // it: the state read as "fallback", then the card checked after the switch
  // hid it. Read the state and what it shows in ONE evaluate, and retry until
  // the snapshot shows either the scene or the card.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const world = document.querySelector<HTMLElement>(".rh-world");
          const state = world?.dataset.renderState;
          const canvases = world?.querySelectorAll("canvas").length ?? 0;
          const card = world?.querySelector<HTMLElement>(".rh-world__fallback");
          const box = card?.getBoundingClientRect();
          const cardShown = Boolean(
            card && box && box.width > 0 && box.height > 0 &&
              getComputedStyle(card).display !== "none" &&
              getComputedStyle(card).visibility !== "hidden",
          );
          if (state === "animated" || state === "static") {
            return canvases === 1 ? "scene" : `${state} with ${canvases} canvases`;
          }
          if (state === "fallback") return cardShown ? "fallback card" : "fallback card hidden";
          return `unexpected render state: ${state}`;
        }),
      { message: "the hero shows its 3D scene or its fallback card", timeout: 10_000 },
    )
    .toMatch(/^(scene|fallback card)$/);
});

test("the core page and native FAQ work without JavaScript", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(baseURL ?? "http://localhost:3000");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Join Accqui for free" }).first(),
  ).toHaveAttribute("href", "https://rewards.accqui.com/auth/signup?next=/app");
  await page
    .locator("summary", { hasText: "Are booking fees really £0?" })
    .click();
  await expect(
    page.getByText("Yes. Accqui adds no booking fee.", { exact: false }),
  ).toBeVisible();
  await context.close();
});

test("uses one editorial type system and explains the booking-fee distinction", async ({
  page,
}) => {
  await page.goto("/");
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(/Rent paid\.\s*Life opens up\./);
  await expect(heading).toHaveCSS("font-family", /Archivo/i);
  await expect(page.locator(".rh-policy-note")).toContainText(
    "Points, not cash withdrawals",
  );
  await expect(page.locator(".rh-demo-ticket__total")).toHaveCSS(
    "font-family",
    /Archivo/i,
  );
  await expect(page.locator(".rewards-home em")).toHaveCount(0);
  await expect(page.locator(".rh-fee-question")).toHaveText(/Your ticket price\.\s*No Accqui booking fee\./);
  await expect(
    page.getByRole("heading", { name: "Why pay a booking fee?" }),
  ).toBeVisible();
  await expect(page.locator(".rh-events__note")).toHaveText(
    "£0 Accqui booking fee. With or without points.",
  );
});

test("3D scene follows the rent, points and ticket chapters without page errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const scene = page.locator(".rh-world");
  await expectRendererReady(scene, "animated");
  await expect(scene).toHaveAttribute("data-chapter", "0");
  await page.locator('[data-world-stage="1"]').scrollIntoViewIfNeeded();
  await expect(scene).toHaveAttribute("data-chapter", "1");
  await page.locator('[data-world-stage="2"]').scrollIntoViewIfNeeded();
  await expect(scene).toHaveAttribute("data-chapter", "2");
  expect(errors).toEqual([]);
});

test("WebGL fallback stays visible when paused or reduced motion is requested", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: Parameters<typeof original>
    ) {
      if (String(args[0]).startsWith("webgl")) {
        document.documentElement.dataset.testWebglAttempted = "true";
        return null;
      }
      return original.apply(this, args);
    } as typeof original;
  });
  await page.goto("/");
  // Do not mistake the initial server-rendered card for a tested GPU failure.
  await expect(page.locator("html")).toHaveAttribute(
    "data-test-webgl-attempted",
    "true",
  );
  await expect(page.locator(".rh-world")).toHaveAttribute(
    "data-render-state",
    "fallback",
  );
  await expect(page.locator(".rh-world__fallback")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page
    .getByRole("switch", { name: "Apply 1,000 example points" })
    .click();
  await expect(page.locator(".rh-demo-ticket__total")).toContainText("£24.00");
  await page.getByRole("button", { name: "Pause page animations" }).click();
  await expect(page.locator(".rewards-home")).toHaveAttribute("data-motion", "paused");
  await expect(page.locator(".rh-world")).toHaveAttribute("data-render-state", "fallback");
  await expect(page.locator(".rh-world__fallback")).toBeVisible();
  await expect(page.locator(".rh-world__fallback")).toHaveCSS("animation-play-state", "paused");
  await page.getByRole("button", { name: "Resume page animations" }).click();
  await expect(page.locator(".rewards-home")).toHaveAttribute("data-motion", "playing");
  await expect(page.locator(".rh-world")).toHaveAttribute("data-render-state", "fallback");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".rh-world__fallback")).toHaveCSS("animation-name", "none");
  await expect(page.locator(".rh-world__fallback")).toHaveCSS("transition-duration", "0s");
  await expect(page.getByRole("button", { name: "Pause page animations" })).toBeHidden();
  await expect(page.locator(".rh-world")).toHaveAttribute("data-render-state", "fallback");
  await expect(page.locator(".rh-world__fallback")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("context loss keeps the product journey and fallback available", async ({
  page,
}) => {
  await page.goto("/");
  await expectRendererReady(page.locator(".rh-world"), "animated");
  await page.locator(".rh-world canvas").evaluate((canvas) => {
    const gl = (canvas as HTMLCanvasElement).getContext("webgl2");
    const extension = gl?.getExtension("WEBGL_lose_context");
    if (!extension) throw new Error("The real WebGL context must support deliberate context loss");
    extension.loseContext();
  });
  await expect(page.locator(".rh-world")).toHaveAttribute(
    "data-render-state",
    "fallback",
  );
  await expect(page.locator(".rh-world__fallback")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("event fee message remains separated and readable", async ({ page }) => {
  await page.goto("/#events");
  await expect(
    page.getByRole("heading", { name: "Why pay a booking fee?" }),
  ).toBeVisible();
  const layout = await page.locator("#events").evaluate((section) => {
    const heading = section.querySelector("h2")!.getBoundingClientRect();
    const zero = section
      .querySelector(".rh-events__zero")!
      .getBoundingClientRect();
    return {
      headingBottom: heading.bottom,
      zeroTop: zero.top,
    };
  });
  expect(layout.zeroTop).toBeGreaterThanOrEqual(layout.headingBottom);
  await expect(page.locator(".rh-events__description")).toBeVisible();
});
