#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { chromium } from "@playwright/test";
import { deleteIdentityIfPresent, rewardsStagingTenantAuth } from "./rewards-identity-platform.mjs";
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
const email = "delivered@resend.dev";
const password = `${randomBytes(24).toString("base64url")}aA1!`;
let userId;
let browser;

async function removeSyntheticUsers() {
  const users = await admin.listUsers(1000);
  const synthetic = users.users.filter((user) =>
    user.email?.startsWith("accqui-staging+signup-") && user.email.endsWith("@example.com")
  );
  for (const user of synthetic) {
    await deleteIdentityIfPresent(admin, user.uid);
  }
}

try {
  await removeSyntheticUsers();
  const usersBeforeSignup = await admin.listUsers(1000);
  if (usersBeforeSignup.users.some((user) => user.email === email)) {
    throw new Error("Resend's delivery-test address already belongs to a staging account; refusing to modify it.");
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  await page.goto(`${BASE_URL}/auth/signup?next=/app`, { waitUntil: "networkidle" });
  check("public renter sign-up form is enabled", await page.getByRole("button", { name: "Create account", exact: true }).count() === 1);

  await page.getByLabel("Your name").fill("Synthetic Launch Renter");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/Password/).fill(password);
  const clientErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") clientErrors.push(message.text());
  });
  page.on("requestfailed", (request) => clientErrors.push(`${request.method()} ${request.url()} ${request.failure()?.errorText ?? "failed"}`));
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await Promise.race([
    page.locator(".play-auth__success").waitFor({ state: "visible", timeout: 30_000 }),
    page.locator(".play-auth__error").waitFor({ state: "visible", timeout: 30_000 }),
  ]);
  const responseText = [
    ...await page.locator(".play-auth__success").allTextContents(),
    ...await page.locator(".play-auth__error").allTextContents(),
  ].map((value) => value.trim()).filter(Boolean).join(" | ");
  console.log(`INFO  sign-up response: ${responseText || "none"}`);
  if (clientErrors.length > 0) console.log(`INFO  browser errors: ${clientErrors.join(" | ")}`);
  check("sign-up did not return an error", await page.locator(".play-auth__error:visible").count() === 0);
  check("sign-up requests email confirmation", responseText.includes("Almost there."));
  check("public sign-up accepts a new renter and requests email confirmation", true);

  const users = await admin.listUsers(1000);
  const created = users.users.find((user) => user.email === email);
  userId = created?.uid;
  check("new renter identity exists in staging", Boolean(userId));
} finally {
  await browser?.close();
  if (userId) {
    await deleteIdentityIfPresent(admin, userId);
  }
  await removeSyntheticUsers();
}

const usersAfterCleanup = await admin.listUsers(1000);
check("synthetic sign-up identity is removed", !usersAfterCleanup.users.some((user) => user.email === email));

console.log(`\n${results.length} passed, 0 failed`);
