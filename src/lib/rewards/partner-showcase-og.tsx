/* eslint-disable @next/next/no-img-element -- ImageResponse draws <img> into a PNG; next/image does not apply. */
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { LEEDS_PARTNER_SHOWCASE, SHOWCASE_OFFER_WINDOW_LABEL, inkFor, type ShowcasePartner } from "./partner-showcase";
import { publicOfferReleaseCopy } from "./public-offer-release";
import { isRenterClubEnabled } from "./renter-club-contract";

// Social preview cards for the Leeds partner showcase. Text only: no partner
// artwork is fetched while rendering, so a slow or changed partner website
// can never break a preview.

export const SHOWCASE_OG_SIZE = { width: 1200, height: 630 };
const INK = "#0F111E";
const GREEN = "#26765F";
const MUTED = "#555B66";
const FONT = "system-ui, -apple-system, sans-serif";

async function logoDataUri(): Promise<string> {
  const logo = await readFile(join(process.cwd(), "public/accqui-logo.svg"));
  return `data:image/svg+xml;base64,${logo.toString("base64")}`;
}

export async function showcaseOgImage(): Promise<ImageResponse> {
  const enabled = isRenterClubEnabled();
  const copy = publicOfferReleaseCopy(enabled);
  const logo = await logoDataUri();
  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: 64, background: "#F8F5EE", fontFamily: FONT }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <img src={logo} alt="Accqui" width={200} height={62} style={{ display: "block" }} />
          <span style={{ fontSize: 16, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase", color: GREEN }}>Leeds partner offers</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 76, fontWeight: 600, letterSpacing: -3, lineHeight: 1.02, color: INK }}>{enabled ? `Open offers at ${LEEDS_PARTNER_SHOWCASE.length} Leeds places.` : `Browse ${LEEDS_PARTNER_SHOWCASE.length} Leeds partners.`}</div>
          <div style={{ fontSize: 26, lineHeight: 1.25, color: MUTED }}>{copy.share}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {LEEDS_PARTNER_SHOWCASE.map((partner) => (
            <div key={partner.id} style={{ display: "flex", alignItems: "center", gap: 9, padding: "8px 15px", borderRadius: 999, background: "#FFFFFF", border: "1px solid rgba(15,17,30,0.12)" }}>
              <div style={{ width: 13, height: 13, borderRadius: 7, background: partner.tint }} />
              <span style={{ fontSize: 19, fontWeight: 700, color: INK }}>{partner.name}</span>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 20, color: MUTED }}>
          <span>Free membership · {SHOWCASE_OFFER_WINDOW_LABEL}</span>
          <span>accqui.com/rent-rewards</span>
        </div>
      </div>
    ),
    SHOWCASE_OG_SIZE,
  );
}

export async function partnerOgImage(partner: ShowcasePartner): Promise<ImageResponse> {
  const enabled = isRenterClubEnabled();
  const copy = publicOfferReleaseCopy(enabled);
  const logo = await logoDataUri();
  const ink = inkFor(partner.tint);
  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", background: "#F8F5EE", fontFamily: FONT }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "52px 64px 44px", background: partner.tint, color: ink }}>
          <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase" }}>{partner.category}</span>
          <span style={{ fontSize: 84, fontWeight: 600, letterSpacing: -3, lineHeight: 1 }}>{partner.name}</span>
          <span style={{ fontSize: 24 }}>{partner.postcode ? `${partner.area}, ${partner.postcode}` : partner.area}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flexGrow: 1, padding: "40px 64px 48px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase", color: GREEN }}>{enabled ? (partner.offers.length > 1 ? "Open offers" : "Open offer") : (partner.offers.length > 1 ? "Published offers" : "Published offer")}</span>
            <span style={{ fontSize: partner.offers.length > 1 ? 50 : 64, fontWeight: 700, letterSpacing: -2, color: INK }}>{partner.offers.map((offer) => offer.title).join(" · ")}</span>
            <span style={{ fontSize: 22, lineHeight: 1.25, color: MUTED }}>{`${enabled && partner.offers[0]?.when ? `${partner.offers[0].when}. ` : ""}${copy.partnerShare}`}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <img src={logo} alt="Accqui" width={160} height={50} style={{ display: "block" }} />
            <span style={{ fontSize: 20, color: MUTED }}>{`Valid ${SHOWCASE_OFFER_WINDOW_LABEL}`}</span>
          </div>
        </div>
      </div>
    ),
    SHOWCASE_OG_SIZE,
  );
}
