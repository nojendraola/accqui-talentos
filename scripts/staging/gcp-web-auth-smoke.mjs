import { randomBytes, randomUUID } from "node:crypto";
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const baseUrl = process.env.ACCQUI_GCP_CANDIDATE_URL;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!baseUrl || !supabaseUrl || !serviceRole) {
  throw new Error("Candidate URL and Supabase server credentials are required.");
}

const admin = createClient(supabaseUrl, serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const email = `gcp-web-smoke+${randomUUID()}@example.invalid`;
const password = `${randomBytes(24).toString("base64url")}aA1!`;
let userId;
let browser;

try {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: "GCP web smoke test" },
  });
  if (error || !data.user) throw error ?? new Error("Temporary user was not created.");
  userId = data.user.id;

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${baseUrl}/auth/signin?next=%2Fportal`, {
    waitUntil: "networkidle",
  });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/portal", { timeout: 30_000 });

  const cookies = await context.cookies(baseUrl);
  if (!cookies.some((cookie) => cookie.name.startsWith("sb-"))) {
    throw new Error("The candidate did not establish a Supabase session cookie.");
  }

  console.log(JSON.stringify({ authenticated: true, destination: "/portal" }));
} finally {
  await browser?.close();
  if (userId) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw error;
  }
}
