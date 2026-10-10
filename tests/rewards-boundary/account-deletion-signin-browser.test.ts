// Real SignInForm + deletion result component in offline Chromium. Identity
// Toolkit and the same-origin deletion endpoint are synthetic route fixtures;
// no live identity, account closure, Next router or hosted acceptance.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { rolldown } from "rolldown";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

type Harness = Window & typeof globalThis & { deletionQA: { pushes: string[]; actions: string[]; render: (view: "signin" | "result") => void } };

const idToken = `${"a".repeat(24)}.${"b".repeat(24)}.${"c".repeat(24)}`;
const fixture = "http://localhost/deletion-qa";
const receiptKey = "accqui:rewards-account-closure";
let browser: Browser, context: BrowserContext, page: Page, script: string;
let deletion: { status: number; body: unknown };
const deletionBodies: string[] = [];
const unexpected: string[] = [];
const pageErrors: string[] = [];

beforeAll(async () => {
  const bundle = await rolldown({
    input: "\0deletion-entry", platform: "browser",
    transform: { jsx: "react-jsx", define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      // Shared auth helpers read optional public origins; none is configured here.
      "process.env": "window.deletionEnv",
    } },
    plugins: [{
      name: "offline-deletion-signin",
      resolveId(id) {
        if (id === "\0deletion-entry") return id;
        if (id === "next/navigation" || id === "next/link" || id === "@/app/auth/actions" || id === "@/components/auth/IdentityPlatformGoogleButton") return `\0stub:${id}`;
        if (/^server-only$|transport|api-credential|supabase|^node:/.test(id)) throw new Error(`Unmocked server boundary: ${id}`);
        if (id.startsWith("@/")) { const path = resolve("src", id.slice(2)); return [path, `${path}.tsx`, `${path}.ts`].find(existsSync); }
      },
      load(id) {
        if (id === "\0stub:next/link") return 'import React from "react"; export default function Link(props) { return React.createElement("a", props); }';
        // A push re-mounts the result view, as a client-side navigation would.
        if (id === "\0stub:next/navigation") return `
          export function useRouter() { return { refresh() {}, push(href) { window.deletionQA.pushes.push(href); window.deletionQA.render("result"); } }; }
          export function useSearchParams() { return new URLSearchParams(); }`;
        if (id === "\0stub:@/app/auth/actions") return `
          const refuse = name => async () => { window.deletionQA.actions.push(name); throw new Error("Synthetic action must not run"); };
          export const signInWithPasswordAction = refuse("password");
          export const signInWithGoogleIdTokenAction = refuse("google-id-token");
          export const signInWithGoogleAction = refuse("google");`;
        if (id === "\0stub:@/components/auth/IdentityPlatformGoogleButton") return "export function IdentityPlatformGoogleButton() { return null; }";
        if (id === "\0deletion-entry") return `
          import React from "react"; import { createRoot } from "react-dom/client";
          import { SignInForm } from ${JSON.stringify(resolve("src/components/auth/SignInForm.tsx"))};
          import { AccountDeletionResult } from ${JSON.stringify(resolve("src/components/rewards/AccountDeletionResult.tsx"))};
          const root = createRoot(document.getElementById("root"));
          const identity = { mode: "identity-platform", identityPlatform: { apiKey: "synthetic-public-key", tenantId: "synthetic-tenant", googleClientId: "" } };
          window.deletionQA = { pushes: [], actions: [], render: view => root.render(view === "result"
            ? React.createElement(AccountDeletionResult, { homeHref: "/rent-rewards" }, React.createElement("main", null, React.createElement("h1", null, "Check your account deletion result.")))
            : React.createElement(SignInForm, { identity, nextPath: "/app", accountDeletion: true })) };
          window.deletionQA.render("signin");`;
      },
    }],
  });
  try { script = (await bundle.generate({ format: "iife" })).output.filter(item => item.type === "chunk").map(item => item.code).join("\n"); }
  finally { await bundle.close(); }
  browser = await chromium.launch({ headless: true });
}, 30_000);

beforeEach(async () => {
  deletionBodies.length = 0; unexpected.length = 0; pageErrors.length = 0;
  deletion = { status: 200, body: { deleted: true } };
  context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", route => {
    const request = route.request();
    if (request.url() === fixture) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en"><body><div id="root"></div><script>window.deletionEnv={}</script></body></html>' });
    if (request.url().startsWith("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?")) {
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ idToken }) });
    }
    if (request.url() === "http://localhost/api/rewards/account-deletion" && request.method() === "POST") {
      deletionBodies.push(request.postData() ?? "");
      return route.fulfill({ status: deletion.status, contentType: "application/json", body: JSON.stringify(deletion.body) });
    }
    unexpected.push(request.url());
    return route.abort();
  });
  page = await context.newPage(); page.setDefaultTimeout(3000);
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(fixture); await page.addScriptTag({ content: script });
});
afterEach(async () => {
  expect(pageErrors).toEqual([]);
  expect(unexpected).toEqual([]);
  expect(await page.evaluate(() => (window as Harness).deletionQA.actions)).toEqual([]);
  await context?.close();
});
afterAll(async () => { await browser?.close(); });

async function confirmDeletion() {
  await page.getByLabel("Email").fill("member@example.test");
  await page.getByLabel("Password").fill("synthetic-password");
  await page.getByRole("button", { name: "Confirm and delete account" }).click();
}
const pushes = () => page.evaluate(() => (window as Harness).deletionQA.pushes);
const receipt = () => page.evaluate(key => sessionStorage.getItem(key), receiptKey);

describe("account deletion through the sign-in form", () => {
  it.each(["cleanup_pending"])("shows a truthful closure confirmation, not a connection error, for %s", async (status) => {
    deletion = { status: 200, body: { status } };
    await confirmDeletion();
    await browserExpect(page.getByRole("heading", { level: 1, name: "Your Accqui Rewards account is closed." })).toBeVisible();
    await browserExpect(page.getByText("A few deletion steps are still finishing and will be completed without you needing to do anything — you don't need to try again.")).toBeVisible();
    await browserExpect(page.getByText(/removing them at the end of that period is not yet automatic/)).toBeVisible();
    await browserExpect(page.getByRole("link", { name: "support@accqui.com" })).toHaveAttribute("href", "mailto:support@accqui.com");
    await browserExpect(page.getByText("Couldn't reach the server", { exact: false })).toHaveCount(0);
    expect(await pushes()).toEqual(["/account-deletion/confirmed"]);
    expect(deletionBodies).toEqual([JSON.stringify({ idToken })]);
    expect(JSON.parse((await receipt())!)).toEqual({ status, at: expect.any(Number) });
  });

  it("confirms a complete deletion from the API-confirmed body and replaces a stale receipt", async () => {
    await page.evaluate(key => sessionStorage.setItem(key, JSON.stringify({ status: "cleanup_pending", at: Date.now() })), receiptKey);
    await confirmDeletion();
    await browserExpect(page.getByRole("heading", { level: 1, name: "Your Accqui Rewards account is closed and your sign-in has been removed." })).toBeVisible();
    await browserExpect(page.getByText(/removing them at the end of that period is not yet automatic/)).toBeVisible();
    await browserExpect(page.getByText(/still finishing/)).toHaveCount(0);
    await browserExpect(page.getByText("Couldn't reach the server", { exact: false })).toHaveCount(0);
    expect(await pushes()).toEqual(["/account-deletion/confirmed"]);
    expect(JSON.parse((await receipt())!)).toEqual({ status: "deleted", at: expect.any(Number) });
  });

  it("explains a closure whose browser session could not be cleared, with cookie instructions and no retry promise", async () => {
    deletion = { status: 200, body: { status: "session_not_cleared" } };
    await confirmDeletion();
    await browserExpect(page.getByRole("heading", { level: 1, name: "Your Accqui Rewards account is closed." })).toBeVisible();
    await browserExpect(page.getByText(/couldn't clear this browser's session afterwards/)).toBeVisible();
    await browserExpect(page.getByText(/To finish, clear this site's cookies/)).toBeVisible();
    await browserExpect(page.getByText(/will be completed without you needing to do anything/)).toHaveCount(0);
    await browserExpect(page.getByText(/sign-in has been removed/)).toHaveCount(0);
    expect(await pushes()).toEqual(["/account-deletion/confirmed"]);
    expect(JSON.parse((await receipt())!)).toEqual({ status: "session_not_cleared", at: expect.any(Number) });
  });

  it("keeps the non-committal result page for an unrecognised OK body and drops a stale receipt", async () => {
    await page.evaluate(key => sessionStorage.setItem(key, JSON.stringify({ status: "deleted", at: Date.now() })), receiptKey);
    deletion = { status: 200, body: {} };
    await confirmDeletion();
    await browserExpect(page.getByRole("heading", { level: 1, name: "Check your account deletion result." })).toBeVisible();
    await browserExpect(page.getByText(/Your Accqui Rewards account is closed/)).toHaveCount(0);
    expect(await pushes()).toEqual(["/account-deletion/confirmed"]);
    expect(await receipt()).toBeNull();
  });

  it.each([
    [503, { code: "account_deletion_unavailable" }],
    [401, { code: "recent_auth_required" }],
    [503, { code: "web_account_deletion_unavailable" }],
  ])("still shows an error and stays on the form for a refused deletion %i %j", async (status, body) => {
    deletion = { status, body };
    await confirmDeletion();
    await browserExpect(page.getByRole("alert")).toHaveText("Couldn't reach the server. Check your connection and try again.");
    await browserExpect(page.getByRole("button", { name: "Confirm and delete account" })).toBeEnabled();
    expect(await pushes()).toEqual([]);
    expect(await receipt()).toBeNull();
  });
});
