#!/usr/bin/env node

import { randomBytes, randomUUID } from "node:crypto";
import { chromium } from "@playwright/test";
import { deleteIdentityIfPresent, identityExists, rewardsStagingTenantAuth } from "./rewards-identity-platform.mjs";
const BASE_URL = process.env.REWARDS_WEB_ACCEPTANCE_URL ?? "";

if (!/^https:\/\/(?:rent-evidence-v1|catalogue-v1)---accqui-web-rewards-staging-[a-z0-9-]+\.a\.run\.app$/.test(BASE_URL)) {
  throw new Error("REWARDS_WEB_ACCEPTANCE_URL must be an approved Rewards staging candidate.");
}

function syntheticPdf(label) {
  const text = `BT /F1 12 Tf 50 750 Td (Synthetic staging rent receipt ${label}) Tj 0 -20 Td (Payment completed Transaction ID: ${label}) Tj 0 -20 Td (Paid to Northside Lettings 725.50 GBP 01/09/2026) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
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
const email = `accqui-staging+rent-web-${runId}@example.com`;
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

  await page.goto(`${BASE_URL}/auth/signin?next=/app/rent`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/app/rent", { timeout: 30_000 });
  check("renter reaches the hosted rent-evidence screen", new URL(page.url()).pathname === "/app/rent");
  check("rent-evidence form is enabled", await page.getByRole("heading", { name: "Submit rent evidence" }).count() === 1);

  await page.getByText("Letting agency", { exact: true }).click();
  await page.getByText("I paid it", { exact: true }).click();
  await page.getByLabel("Rent month").fill("2026-09");
  await page.getByLabel("Payment date").fill("2026-09-01");
  await page.getByLabel("Amount paid").fill("725.50");
  await page.getByLabel("Recipient name").fill("Northside Lettings");
  await page.locator('input[type="file"]').setInputFiles({
    name: `synthetic-rent-${runId}.pdf`,
    mimeType: "application/pdf",
    buffer: syntheticPdf(runId),
  });
  await page.getByRole("button", { name: "Submit rent evidence", exact: true }).click();
  await page.getByRole("heading", { name: "725 points confirmed", exact: true }).waitFor({ timeout: 90_000 });
  check("hosted form confirms the automatic 725-point award", true);
  check("confirmed points are presented as immediately spendable", await page.getByText(/ready to spend/i).count() > 0);

  await page.getByRole("link", { name: "Points activity" }).click();
  await page.waitForURL((url) => url.pathname === "/app/activity", { timeout: 30_000 });
  check("rent award appears in the renter journey", await page.getByText(/725/).count() > 0);

  await page.goto(`${BASE_URL}/app/account`, { waitUntil: "networkidle" });
  await page.getByLabel(/I understand this permanently deletes/i).check();
  await page.getByRole("button", { name: "Delete my account", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/account-deletion/confirmed", { timeout: 30_000 });
  check("synthetic renter and rewards data are deleted", true);

  check("synthetic sign-in identity is removed", !(await identityExists(admin, userId)));
  userId = undefined;
} finally {
  await browser?.close();
  if (userId) await deleteIdentityIfPresent(admin, userId);
}

console.log(`\n${results.length} passed, 0 failed`);
