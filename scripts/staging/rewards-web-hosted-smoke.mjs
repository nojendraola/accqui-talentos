#!/usr/bin/env node

import { randomBytes, randomUUID } from "node:crypto";
import { chromium } from "@playwright/test";
import { deleteIdentityIfPresent, identityExists, rewardsStagingTenantAuth } from "./rewards-identity-platform.mjs";
const BASE_URL = process.env.REWARDS_WEB_ACCEPTANCE_URL ?? "";

if (!/^https:\/\/(?:accqui-rewards-staging\.web\.app|rewards-staging\.accqui\.com|rewards-v1---accqui-web-rewards-staging-iri6v57qwq-nw\.a\.run\.app)$/.test(BASE_URL)) {
  throw new Error("REWARDS_WEB_ACCEPTANCE_URL must be an approved Rewards staging origin.");
}

const results = [];
function check(name, condition) {
  const ok = Boolean(condition);
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) throw new Error(name);
}

const admin = rewardsStagingTenantAuth();
const runId = randomUUID();
const email = `accqui-staging+web-${runId}@example.com`;
const password = `${randomBytes(24).toString("base64url")}aA1!`;
let userId;
let browser;

try {
  userId = randomUUID();
  await admin.createUser({
    uid: userId,
    email,
    password,
    emailVerified: true,
    disabled: false,
  });

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(`${BASE_URL}/auth/signin?next=/app`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/app", { timeout: 30_000 });
  check("password login reaches the Rewards renter dashboard", new URL(page.url()).pathname === "/app");

  const cookiesAfterLogin = await context.cookies(BASE_URL);
  console.log(`INFO  auth cookies after login: ${cookiesAfterLogin.map(({ name, secure, httpOnly, sameSite }) => `${name}[secure=${secure},httpOnly=${httpOnly},sameSite=${sameSite}]`).join(", ") || "none"}`);
  const authCookie = cookiesAfterLogin.find(({ name }) => name === "__session");
  check("Rewards session uses the secure Identity Platform cookie", Boolean(authCookie?.httpOnly && authCookie.secure));

  page.on("request", async (request) => {
    const url = new URL(request.url());
    if (url.origin !== BASE_URL || url.pathname !== "/app" || !request.isNavigationRequest()) return;
    const headers = await request.allHeaders();
    console.log(`INFO  reload request carries Rewards auth cookie: ${headers.cookie?.includes("__session=") === true}`);
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === BASE_URL && url.pathname === "/app" && response.request().isNavigationRequest()) {
      console.log(`INFO  reload response status: ${response.status()}`);
    }
  });

  await page.reload({ waitUntil: "networkidle" });
  const reloadPath = new URL(page.url()).pathname;
  console.log(`INFO  path after reload: ${reloadPath}`);
  check("Rewards session survives a full reload", reloadPath === "/app");

  await page.goto(`${BASE_URL}/partners/portal`, { waitUntil: "networkidle" });
  check(
    "renter session cannot enter the business dashboard",
    !page.url().includes("/partners/portal") || await page.getByText(/no partner access|not assigned|unavailable|sign in/i).count() > 0,
  );

  await page.goto(`${BASE_URL}/app/account`, { waitUntil: "networkidle" });
  await page.getByLabel(/I understand this permanently deletes/i).check();
  await page.getByRole("button", { name: "Delete my account", exact: true }).click();
  await Promise.race([
    page.waitForURL((url) => url.pathname === "/account-deletion/confirmed", { timeout: 30_000 }),
    page.locator(".rent-notice[role=alert]").waitFor({ state: "visible", timeout: 30_000 }),
  ]);
  const deletionAlerts = await page.locator(".rent-notice[role=alert]").allTextContents().catch(() => []);
  if (deletionAlerts.length > 0) console.log(`INFO  deletion response: ${deletionAlerts.map((value) => value.trim()).join(" | ")}`);
  console.log(`INFO  path after deletion request: ${new URL(page.url()).pathname}`);
  check("hosted account deletion reaches confirmation", new URL(page.url()).pathname === "/account-deletion/confirmed");

  check("Rewards sign-in identity is removed", !(await identityExists(admin, userId)));
  userId = undefined;
} finally {
  await browser?.close();
  if (userId) await deleteIdentityIfPresent(admin, userId);
}

console.log(`\n${results.length} passed, 0 failed`);
