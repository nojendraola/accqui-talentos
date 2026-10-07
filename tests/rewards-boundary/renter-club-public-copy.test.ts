// Rendered public copy only. No identity, API, financial or eligibility evidence.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { syntheticPublicPartners } from "./public-gcp-catalogue-fixtures";
vi.mock("@/lib/rewards/public-catalogue", () => ({
  listPublicPartners: async () => ({ state: "ready", partners: syntheticPublicPartners() }),
  getPublicPartner: async (id: string) => ({ state: "ready", partner: syntheticPublicPartners().find((item) => item.id === id) }),
  publicPartnerHref: (partner: { id: string }) => `/rent-rewards/partners/${partner.id}`,
}));
vi.mock("@/components/rewards/CatalogueRefresh", () => ({ CatalogueRefresh: () => null }));

vi.mock("@/components/marketing/ShareLinkButton", () => ({
  ShareLinkButton: ({ text, label = "Share" }: { text: string; label?: string }) => React.createElement("button", { "data-share-text": text }, label),
}));

vi.mock("@/lib/rewards/google-places", () => ({
  findGooglePlace: vi.fn(async () => undefined),
}));

import RentRewardsLanding, { generateMetadata as generateLandingMetadata } from "@/app/rent-rewards/page";
import ShowcasePartnerPage, { generateMetadata } from "@/app/rent-rewards/partners/[partnerId]/page";
import { OfferList, OfferSteps } from "@/components/marketing/PartnerShowcaseParts";
import { LEEDS_PARTNER_SHOWCASE } from "@/lib/rewards/partner-showcase";
import { CLUB_NOT_OPEN, EXISTING_VOUCHER_TERMS } from "@/lib/rewards/public-offer-release";

const legacyPartner = LEEDS_PARTNER_SHOWCASE[0];
const partner = syntheticPublicPartners()[0];
const visibleText = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
let html: string;
let text: string;
beforeAll(async () => {
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-30T12:00:00Z"));
  html = renderToStaticMarkup(await RentRewardsLanding());
  text = visibleText(html);
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("public renter club copy", () => {
  it("puts rent verification before any redemption in metadata and share text", async () => {
    const metadata = await generateLandingMetadata();
    for (const description of [metadata.description, metadata.openGraph?.description, metadata.twitter?.description]) {
      expect(description).toContain("Verify rent before any offer redemption");
      expect(description).toContain("Standard offers cost zero points");
    }
    expect(html).toContain('data-share-text="Browse 16 published partners.');
    expect(html).toContain("Verified rent is required before any offer redemption; standard offers cost zero points after verification.");
  });

  it("describes standard zero-point offers without converting priced rewards", () => {
    expect(text).toContain("Standard offers cost zero points after verification, with no minimum points balance.");
    expect(text).toContain("Points rewards retain their displayed points costs.");
    expect(text).toContain("Browsing does not grant redemption access");
  });

  it("states the whole-pound earning rate and monthly member cap without a lifetime pilot cap", () => {
    expect(text).toContain("Earn 1 point for each whole £1 of verified rent, capped at 1,500 points per member per rent month.");
    expect(text).not.toMatch(/3,?000|lifetime|pilot cap|launch pilot/i);
    expect(text).toContain("Accepted awards are confirmed and immediately spendable.");
  });

  it("uses automatic accepted-rent verification without universal document or sponsor promises", () => {
    expect(text).toContain("Automatic verification");
    expect(text).toContain("rent you paid yourself, for this month or the previous month");
    expect(text).toContain("The payment must be made in that rent month.");
    expect(text).toContain("Uploading a document alone is not verification.");
    expect(text).toContain("Rejected or unverified evidence earns no points.");
  });

  it("replaces obsolete embedded no-account steps with the three returning-user taps", () => {
    const journey = html.match(/<ol class="market-showcase-steps"[\s\S]*?<\/ol>/)?.[0];
    expect(journey).toBeTruthy();
    expect(journey).toContain("after rent verification");
    expect(journey?.match(/<li>/g)).toHaveLength(3);
    const order = ["Open the offer", "Tap Redeem", "Confirm staff are ready"].map((label) => journey!.indexOf(label));
    expect(order[0]).toBeGreaterThan(-1); expect(order[1]).toBeGreaterThan(order[0]); expect(order[2]).toBeGreaterThan(order[1]);
    expect(journey).toContain("live confirmation returned by the service");
    expect(journey).toContain("No QR code is needed");
    expect(text).not.toMatch(/open to everyone|no app, account|no account or points needed|rent checks open soon|manual review|pending points|whoever you pay|earning rate.*finalis/i);
    expect(text).not.toMatch(/(?:5\s*[–-]\s*10|5|10)\s*%\s*(?:rent\s*)?cashback/i);
  });

  it("preserves actual partner facts, filters and existing join/discovery links", () => {
    for (const partner of syntheticPublicPartners()) expect(text).toContain(partner.name);
    expect(html).toContain('aria-label="Filter participating places"');
    expect(html).toContain('href="/auth/signup?next=/app/rent"');
    expect(html).toContain('href="/auth/signin?next=/app/discover"');
    expect(html).toContain('id="live-rewards"');
    expect(text).toContain("Live partners and offers.");
  });

  it.each([false, true])("requires verified rent in shared offer steps (partner page: %s)", (onPartnerPage) => {
    const steps = renderToStaticMarkup(React.createElement(OfferSteps, { onPartnerPage, clubEnabled: true }));
    const copy = visibleText(steps);
    expect(steps.match(/<li>/g)).toHaveLength(3);
    expect(copy).toContain(onPartnerPage ? "Check the hours" : "Choose a place");
    expect(copy).toContain("Sign in and verify rent");
    expect(copy).toContain("Rent verification is required before any offer redemption.");
    expect(copy).toContain("Standard offers then cost zero points, with no minimum points balance.");
    expect(copy).toContain("Open the current offer, tap Redeem and confirm staff are ready.");
    expect(copy).toContain("Show the live confirmation before paying normally.");
    expect(copy).not.toMatch(/mention Accqui|open to everyone|no app, account|no account or points needed|3,?000|lifetime pilot/i);
  });

  it("requires the current account offer in shared offer listings and keeps actual terms", () => {
    const copy = visibleText(renderToStaticMarkup(React.createElement(OfferList, {
      partner: legacyPartner,
      clubEnabled: true,
      now: { date: "2026-09-30", weekday: 3 },
    })));
    expect(copy).toContain("Sign in and verify rent before redeeming.");
    expect(copy).toContain("Check the current offer in your Rewards account.");
    for (const offer of legacyPartner.offers) {
      expect(copy).toContain(offer.title);
      expect(copy).toContain(offer.conditions);
      if (offer.when) expect(copy).toContain(offer.when);
    }
    expect(copy).not.toMatch(/mention Accqui|open to everyone|no account or points needed/i);
  });

  it("keeps the public partner page and share text behind the new redemption gate", async () => {
    const page = await ShowcasePartnerPage({ params: Promise.resolve({ partnerId: partner.id }) });
    const markup = renderToStaticMarkup(page);
    const copy = visibleText(markup);
    expect(copy).toContain(partner.name);
    for (const offer of partner.offers) expect(copy).toContain((offer.terms ?? "").replace(/\s+/g, " "));
    expect(copy).toContain("Verified rent is required before any offer redemption.");
    expect(copy).toContain("Standard offers then cost zero points.");
    expect(copy).toContain("Sign in to view your offers");
    expect(markup).toContain(`/auth/signin?next=${encodeURIComponent(`/app/partner/${partner.id}`)}`);
    expect(markup).toContain('data-share-text="');
    expect(markup).toContain("Verified rent is required before redemption; check current availability in your Rewards account.");
    expect(copy).not.toMatch(/open to everyone|no app, account|no account or points needed|3,?000|lifetime pilot/i);
  });

  it("states the rent gate and actual availability checks in public partner metadata", async () => {
    const partnerMetadata = await generateMetadata({ params: Promise.resolve({ partnerId: partner.id }) });
    expect(partnerMetadata.title).toContain(partner.name);
    for (const description of [partnerMetadata.description, partnerMetadata.openGraph?.description, partnerMetadata.twitter?.description]) {
      expect(description).toContain(partner.description);
      expect(description).toContain("Sign in and verify rent before redeeming.");
      expect(description).toContain("Check current availability and terms in your Rewards account.");
      expect(description).not.toMatch(/mention Accqui|open to everyone|no account or points needed/i);
    }
  });

  it.each([undefined, "false", "TRUE", "1", " true "])("does not advertise unactivated Club redemption when its flag is %s", async (flag) => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
    try {
      const landing = renderToStaticMarkup(await RentRewardsLanding());
      const detail = renderToStaticMarkup(await ShowcasePartnerPage({ params: Promise.resolve({ partnerId: partner.id }) }));
      const metadata = await generateLandingMetadata();
      const partnerMetadata = await generateMetadata({ params: Promise.resolve({ partnerId: partner.id }) });
      for (const markup of [landing, detail]) {
        const copy = visibleText(markup);
        expect(markup).toContain('data-club-redemption="not-open"');
        expect(copy).toContain(CLUB_NOT_OPEN);
        expect(copy).toContain(EXISTING_VOUCHER_TERMS);
        expect(copy).not.toMatch(/tap Redeem|confirm staff are ready|standard offers.*(?:zero|0) points/i);
        expect(markup).toContain('/auth/signup?next=');
      }
      expect(landing.match(/<article class="market-partner-card"/g)).toHaveLength(16);
      for (const description of [metadata.description, metadata.openGraph?.description, metadata.twitter?.description,
        partnerMetadata.description, partnerMetadata.openGraph?.description, partnerMetadata.twitter?.description]) {
        expect(description).toContain(CLUB_NOT_OPEN);
        expect(description).not.toMatch(/zero points|verify rent before.*redemption/i);
      }
      expect(landing).toContain('data-share-text="Browse 16 published partners.');
      expect(landing).toContain(EXISTING_VOUCHER_TERMS);
    } finally { vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true"); }
  });

  it("client showcase parts default off even if the server environment is enabled", async () => {
    // The server must explicitly pass its observed selector into client trees.
    for (const markup of [renderToStaticMarkup(React.createElement(OfferList, { partner: legacyPartner, now: { date: "2026-09-30", weekday: 3 } })),
      renderToStaticMarkup(React.createElement(OfferSteps, {}))]) {
      expect(visibleText(markup)).toContain(CLUB_NOT_OPEN);
      expect(visibleText(markup)).not.toMatch(/tap Redeem|zero points/i);
    }
    const enabled = renderToStaticMarkup(await RentRewardsLanding());
    expect(enabled).toContain('data-club-redemption="enabled"');
    expect(enabled).not.toContain(CLUB_NOT_OPEN);
  });
});
