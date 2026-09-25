import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const alt =
  "Accqui. Your rent. More possibilities. Rent rewards and £0 event booking fees.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OG() {
  // Use this release's official artwork, including on a private preview where
  // the production origin may still serve an older version of the website.
  const logo = await readFile(join(process.cwd(), "public/accqui-logo.svg"));
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          height: "100%",
          width: "100%",
          background: "#F8F5EE",
          padding: 72,
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <img
            src={`data:image/svg+xml;base64,${logo.toString("base64")}`}
            alt="Accqui"
            width={240}
            height={75}
            style={{ display: "block" }}
          />
          <span
            style={{
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: 3,
              textTransform: "uppercase",
              color: "#26765F",
            }}
          >
            Rent rewards · More life
          </span>
        </div>

        {/* Headline */}
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div
            style={{
              fontSize: 92,
              fontWeight: 600,
              lineHeight: 1.02,
              letterSpacing: -3,
              color: "#0F111E",
              maxWidth: 1080,
              display: "flex",
              flexWrap: "wrap",
            }}
          >
            <span>Your rent.</span>
          </div>
          <div
            style={{
              fontSize: 92,
              fontWeight: 600,
              lineHeight: 1.02,
              letterSpacing: -3,
              color: "#26765F",
            }}
          >
            More possibilities.
          </div>
        </div>

        {/* Footer line */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingTop: 28,
            borderTop: "2px solid #DED9CE",
          }}
        >
          <span style={{ fontSize: 20, color: "#636777" }}>
            Rent rewards. Local experiences. £0 Accqui booking fees.
          </span>
          <span style={{ fontSize: 18, color: "#26765F", fontWeight: 700 }}>
            accqui.com
          </span>
        </div>
      </div>
    ),
    size,
  );
}
