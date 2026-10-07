/* eslint-disable @next/next/no-img-element -- ImageResponse draws local artwork into a PNG. */
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { listPublicPartners, type PublicCataloguePartner, type PublicCatalogueResult } from "./public-catalogue";
import { publicOfferReleaseCopy } from "./public-offer-release";
import { isRenterClubEnabled } from "./renter-club-contract";

export const SHOWCASE_OG_SIZE = { width: 1200, height: 630 };
const INK = "#0F111E";
const GREEN = "#26765F";
const MUTED = "#555B66";
const FONT = "system-ui, -apple-system, sans-serif";
const HEADERS = { "Cache-Control": "no-store" };

async function logoDataUri(): Promise<string> {
  const logo = await readFile(join(process.cwd(), "public/accqui-logo.svg"));
  return `data:image/svg+xml;base64,${logo.toString("base64")}`;
}

// The route remains dynamic. Each render reads the current published records;
// only Accqui's bundled artwork is used, with no external image enrichment.
export async function showcaseOgImage(): Promise<ImageResponse> {
  const result: PublicCatalogueResult = await listPublicPartners();
  const copy = publicOfferReleaseCopy(isRenterClubEnabled());
  const logo = await logoDataUri();
  const partners = result.state === "ready" ? result.partners : [];
  const title = result.state === "unavailable" ? "Partner catalogue temporarily unavailable."
    : result.state === "empty" ? "New places. Watch this space." : `Browse ${partners.length} published partners.`;
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: 64, background: "#F8F5EE", fontFamily: FONT }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <img src={logo} alt="Accqui" width={200} height={62} />
        <span style={{ fontSize: 16, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase", color: GREEN }}>Partner offers</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 68, fontWeight: 600, letterSpacing: -3, lineHeight: 1.02, color: INK }}>{title}</div>
        <div style={{ fontSize: 23, lineHeight: 1.3, color: MUTED }}>{result.state === "unavailable" ? "Please try again for current partner details and offers." : result.state === "empty" ? `No partners are published yet. ${copy.share}` : copy.share}</div>
      </div>
      {partners.length ? <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {partners.slice(0, 6).map((partner) => <div key={partner.id} style={{ display: "flex", alignItems: "center", gap: 9, padding: "8px 15px", borderRadius: 999, background: "#FFFFFF", border: "1px solid rgba(15,17,30,0.12)" }}>
          <div style={{ width: 13, height: 13, borderRadius: 7, background: partner.tint }} />
          <span style={{ fontSize: 19, fontWeight: 700, color: INK }}>{partner.name.length > 32 ? `${partner.name.slice(0, 31)}…` : partner.name}</span>
        </div>)}
        {partners.length > 6 ? <span style={{ fontSize: 19, color: MUTED, padding: "8px 0" }}>and {partners.length - 6} more published partners</span> : null}
      </div> : null}
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 20, color: MUTED }}><span>Free membership</span><span>Accqui Rent Rewards</span></div>
    </div>,
    { ...SHOWCASE_OG_SIZE, headers: HEADERS, ...(result.state === "unavailable" ? { status: 503 } : {}) },
  );
}

export async function partnerOgImage(partner: PublicCataloguePartner): Promise<ImageResponse> {
  const copy = publicOfferReleaseCopy(isRenterClubEnabled());
  const logo = await logoDataUri();
  const location = partner.locations.find((item) => item.primary) ?? partner.locations[0];
  const headline = partner.offers.map((offer) => offer.title).join(" · ");
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", background: "#F8F5EE", fontFamily: FONT }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "44px 64px 36px", background: "#C9F3DF", color: INK }}>
        <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase" }}>{partner.category.slice(0, 70)}</span>
        <span style={{ fontSize: partner.name.length > 38 ? 56 : 78, fontWeight: 600, letterSpacing: -3, lineHeight: 1.05 }}>{partner.name.length > 85 ? `${partner.name.slice(0, 84)}…` : partner.name}</span>
        {location ? <span style={{ fontSize: 22 }}>{[location.area, location.postcode].filter(Boolean).join(", ")}</span> : null}
      </div>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flexGrow: 1, padding: "32px 64px 40px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase", color: GREEN }}>{partner.offers.length ? "Published offers" : "Participating partner"}</span>
          <span style={{ fontSize: headline.length > 70 ? 36 : 50, fontWeight: 700, letterSpacing: -1.5, lineHeight: 1.1, color: INK }}>{headline ? headline.length > 160 ? `${headline.slice(0, 159)}…` : headline : "No offers are published."}</span>
          <span style={{ fontSize: 21, lineHeight: 1.3, color: MUTED }}>{copy.partnerShare}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}><img src={logo} alt="Accqui" width={160} height={50} /><span style={{ fontSize: 18, color: MUTED }}>Read the business’s published terms</span></div>
      </div>
    </div>,
    { ...SHOWCASE_OG_SIZE, headers: HEADERS },
  );
}

export async function unavailablePartnerOgImage(state: "not_found" | "unavailable"): Promise<ImageResponse> {
  const logo = await logoDataUri();
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: 64, background: "#F8F5EE", fontFamily: FONT, color: INK }}>
      <img src={logo} alt="Accqui" width={200} height={62} />
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <span style={{ fontSize: 68, fontWeight: 600, letterSpacing: -3, lineHeight: 1.05 }}>{state === "unavailable" ? "Partner details temporarily unavailable." : "This partner is no longer available."}</span>
        <span style={{ fontSize: 26, color: MUTED }}>{state === "unavailable" ? "Please try again for current details and offers." : "Browse the current published partners and offers."}</span>
      </div>
      <span style={{ fontSize: 20, color: GREEN }}>Accqui Rent Rewards</span>
    </div>,
    { ...SHOWCASE_OG_SIZE, status: state === "unavailable" ? 503 : 404, headers: HEADERS },
  );
}
