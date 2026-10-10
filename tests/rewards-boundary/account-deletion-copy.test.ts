// Offline rendering of member-facing account-deletion copy. Not hosted acceptance.
// Rent evidence is kept under the retention policy and removal at the end of
// that period is not yet automatic, so no deletion surface may say otherwise.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/rewards/public-catalogue", () => ({ listPublicPartners: vi.fn(), publicPartnerHref: (partner: { id: string }) => `/rent-rewards/partners/${partner.id}` }));
import { DeleteAccountForm } from "@/components/rewards/DeleteAccountForm";
import { AccountDeletionResultView } from "@/components/rewards/AccountDeletionResult";
import AccountDeletionPage from "@/app/account-deletion/page";
import AccountDeletionResultPage from "@/app/account-deletion/confirmed/page";

afterEach(() => vi.unstubAllEnvs());
const surface = (name: string) => {
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", name); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", name);
  vi.stubEnv("NEXT_PUBLIC_CAREERS_SITE_URL", ""); vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://accqui.com");
};
const claimsDocumentsDeleted = /rent documents[^.]*\bare deleted\b|have been deleted/i;

describe("Rewards account-deletion copy", () => {
  it("does not tell a member their rent documents are deleted when they close the account", () => {
    const html = renderToStaticMarkup(createElement(DeleteAccountForm));
    expect(html).not.toContain("Rent documents you uploaded are deleted");
    expect(html).not.toMatch(claimsDocumentsDeleted);
    expect(html).toContain("are not deleted straight away");
    expect(html).toContain("12 months after our decision on each document");
    expect(html).toContain("an open dispute, a fraud investigation or a legal requirement");
    expect(html).toContain("Removing them at the end of that period is not yet automatic.");
    expect(html).toContain('href="mailto:support@accqui.com"');
    expect(html).not.toContain("hello@accqui.com");
  });

  it("separates the retention policy from current processing on the public deletion page", () => {
    surface("rewards");
    const html = renderToStaticMarkup(createElement(AccountDeletionPage));
    expect(html).toContain("Rent documents: our retention policy keeps rent documents you uploaded for 12 months after our decision on each one, and longer only for an open dispute, a fraud investigation or a legal requirement.");
    expect(html).toContain("Removing them at the end of that period is not yet automatic.");
    expect(html).not.toMatch(claimsDocumentsDeleted);
    expect(html).toContain('href="mailto:support@accqui.com?subject=');
    expect(html).not.toContain("hello@accqui.com");
  });

  it("points the account page deletion fallback at support (static source check, not a render)", () => {
    const source = readFileSync("src/app/app/[[...section]]/page.tsx", "utf8");
    expect(source).toContain("how account deletion works</Link> or email support@accqui.com.");
    expect(source).not.toContain("hello@accqui.com");
  });

  const render = (receipt: "deleted" | "cleanup_pending" | "session_not_cleared") => {
    const html = renderToStaticMarkup(createElement(AccountDeletionResultView, { receipt, homeHref: "/rent-rewards" }, createElement("p", null, "FALLBACK")));
    return { html, text: html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ") };
  };
  const retention = "Rent documents you uploaded are kept under our retention policy (12 months after our decision on each one, longer only for an open dispute, a fraud investigation or a legal requirement); removing them at the end of that period is not yet automatic.";
  const claimsSignInRemoved = /no longer sign in|can(?:no|')t sign in|sign-in (?:has been|was) (?:deleted|removed)/i;
  const claimsItFinishesItself = /will be completed|without you needing to do anything|automatically|on its own|by itself/i;

  it("confirms a complete deletion only as far as the API's 204 established", () => {
    const { html, text } = render("deleted");
    expect(text).toContain("Your Accqui Rewards account is closed and your sign-in has been removed.");
    expect(text).toContain(retention);
    expect(text).toContain("Questions: support@accqui.com .");
    expect(html).toContain('href="mailto:support@accqui.com"');
    expect(html).not.toContain("FALLBACK");
    expect(html).not.toMatch(claimsDocumentsDeleted);
    expect(text).not.toMatch(/still finishing|clear this site's cookies/i);
    expect(text).not.toMatch(/within \d|\d+ days|automatically deleted/i);
  });

  it("tells a member whose session could not be cleared what happened and how to finish, without promising a retry", () => {
    const { html, text } = render("session_not_cleared");
    expect(text).toContain("Your Accqui Rewards account is closed.");
    expect(text).toContain("Closing your account succeeded, but we couldn't clear this browser's session afterwards, so this browser may still look signed in. You don't need to delete your account again.");
    expect(text).toContain("To finish, clear this site's cookies: open your browser's settings, find cookies and site data for this site, and remove them. If you're using a shared or public computer, do this before you leave it.");
    expect(text).toContain(retention);
    expect(text).toContain("Questions: support@accqui.com .");
    expect(html).not.toContain("FALLBACK");
    expect(html).not.toMatch(claimsDocumentsDeleted);
    expect(text).not.toMatch(claimsSignInRemoved);
    expect(text).not.toMatch(claimsItFinishesItself);
    expect(text).not.toMatch(/couldn.t reach the server|try again/i);
  });

  it.each(["cleanup_pending"] as const)("tells a member whose closure is still finishing (%s) that the account is closed, truthfully", (receipt) => {
    const { html, text } = render(receipt);
    expect(text).toContain("Your Accqui Rewards account is closed.");
    expect(text).toContain("A few deletion steps are still finishing and will be completed without you needing to do anything — you don't need to try again.");
    expect(text).toContain("Rent documents you uploaded are kept under our retention policy (12 months after our decision on each one, longer only for an open dispute, a fraud investigation or a legal requirement); removing them at the end of that period is not yet automatic.");
    expect(text).toContain("Questions: support@accqui.com .");
    expect(html).toContain('href="mailto:support@accqui.com"');
    expect(html).not.toContain("FALLBACK");
    expect(html).not.toMatch(claimsDocumentsDeleted);
    expect(text).not.toMatch(claimsSignInRemoved);
    expect(text).not.toMatch(/within \d|\d+ days|automatically deleted/i);
    expect(text).not.toMatch(/couldn.t reach the server|try again later|clear this site's cookies/i);
  });

  it("keeps the non-committal result copy for anyone who just visits the URL", () => {
    surface("rewards");
    const page = renderToStaticMarkup(createElement(AccountDeletionResultPage));
    expect(page).toContain("Check your account deletion result.");
    expect(page).toContain("does not confirm that an account was deleted");
    expect(page).not.toContain("Your Accqui Rewards account is closed.");
    expect(page).not.toMatch(claimsDocumentsDeleted);
    const view = renderToStaticMarkup(createElement(AccountDeletionResultView, { receipt: null, homeHref: "/rent-rewards" }, createElement("p", null, "FALLBACK")));
    expect(view).toBe("<p>FALLBACK</p>");
  });
});
