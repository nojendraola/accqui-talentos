// Partner logos Accqui serves itself, from public/partner-logos. Each is a copy
// of the logo the business publishes on its own website or social accounts
// (the source is recorded beside it), trimmed, placed on white and saved as PNG.
//
// Served from accqui.com so neither a partner card nor a voucher email depends
// on the partner's site being up. PNG on white because Gmail and Outlook do not
// show SVG, and a transparent logo disappears when an email app darkens the
// message. These addresses are in emails people keep, so a file is never
// renamed or deleted: to change a logo, replace the file at the same path and
// update its size here.

export type PartnerLogo = { readonly src: string; readonly width: number; readonly height: number };

type LogoFile = { readonly width: number; readonly height: number; readonly source: string };

/** Keyed by showcase partner id. */
const LOGOS: Readonly<Record<string, LogoFile>> = {
  uyare: { width: 183, height: 84, source: "https://uyare.co.uk/wp-content/uploads/2026/06/uyare-logo.png" },
  tharavadu: { width: 211, height: 99, source: "https://www.tharavadurestaurants.com/images/logo.png" },
  "the-med": { width: 240, height: 240, source: "https://medgreekfood.uk/images/meedgreekfood-1.jpeg" },
  "punjabi-heaven": { width: 212, height: 240, source: "https://punjabiheaven.co.uk/wp-content/uploads/2021/06/ph-logo.png" },
  crumbb: { width: 480, height: 108, source: "https://www.crumbb.co.uk/cdn/shop/files/Main_Logo.png" },
  "m-plus-matcha": { width: 240, height: 240, source: "https://mplusmatcha.com/icon.svg" },
  suraj: { width: 344, height: 181, source: "https://www.surajstore.co.uk/logo.png" },
  // The owned website returns a Cloudflare error, so this is the profile picture.
  "indian-kirana": { width: 150, height: 150, source: "https://www.instagram.com/indiankirana_/" },
  kesar: { width: 480, height: 176, source: "https://kesarrestaurant.co.uk/wp-content/uploads/2025/05/kesar-restaurant-logo-black-1-scaled.webp" },
  "haute-dolci": { width: 240, height: 240, source: "https://hautedolci.co.uk/wp-content/uploads/2023/12/Haute-Dolci-Site-ID-1.png" },
  "yed-care": { width: 240, height: 240, source: "https://yedcare.com/images/logo2.png" },
  dastaan: { width: 173, height: 84, source: "https://dastaan.co.uk/assets/img/logo-hindi.png" },
  "akshar-supermarket": { width: 282, height: 240, source: "https://aksharsupermarket.co.uk/cdn/shop/files/Akshar_Tri-Colour_Logo.jpg" },
  "indian-tiffin-room": { width: 480, height: 213, source: "https://indiantiffinroom.com/wp-content/uploads/2023/08/Indian-Tiffin-Room-logo-v0.7-02.svg" },
  // Hyde Cafe + Bar, whose site has no header logo: this is its icon.
  "hyde-park-cafe": { width: 228, height: 228, source: "https://hydeleeds.co.uk/assets/images/apple-touch-icon.png" },
  // Habbibi, Victoria Gate: the logo on its Leeds page, served by its host, Squarespace.
  habibi: { width: 480, height: 169, source: "https://images.squarespace-cdn.com/content/v1/689326e7e4347521d779d742/a2c7923b-9307-435d-9707-147cd3da6131/Untitled+design.png" },
};

export const PARTNER_LOGO_IDS: readonly string[] = Object.keys(LOGOS);

export function partnerLogo(partnerId: string): PartnerLogo | undefined {
  const file = Object.hasOwn(LOGOS, partnerId) ? LOGOS[partnerId] : undefined;
  return file ? { src: `/partner-logos/${partnerId}.png`, width: file.width, height: file.height } : undefined;
}

export function partnerLogoSource(partnerId: string): string | undefined {
  return Object.hasOwn(LOGOS, partnerId) ? LOGOS[partnerId]?.source : undefined;
}
