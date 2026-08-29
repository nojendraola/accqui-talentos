// Dynamic Open Graph image — Next 15's magic file. Rendered to PNG via next/og
// at request time, cached at the edge. Social shares (Twitter, LinkedIn, iMessage
// preview, Slack, etc.) will pull this 1200×630 image instead of nothing.

import { ImageResponse } from "next/og";
import { siteOrigin } from "@/lib/seo";

export const runtime = "edge";
export const alt =
  "Accqui. Renting in Britain is broken. We're listening first.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OG() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          height: "100%",
          width: "100%",
          background: "#F7F6F3",
          padding: 72,
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        {/* Lockup — wide horizontal logo (icon + wordmark as a single image)
            plus a tagline. The wide lockup is the brand's authoritative
            "press" treatment; using it here makes social shares feel like
            posters rather than app screenshots. next/og's edge runtime
            fetches the URL at render time; same-domain so it's CDN-warm. */}
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          {/* Derive the origin so deploy previews pull the preview's own asset
              rather than always the production logo. (next/og renders to PNG,
              not the DOM, so a plain <img> is correct here — not next/image.) */}
          <img
            src={`${siteOrigin()}/logo-wide-960.png`}
            alt="Accqui"
            width={280}
            height={140}
            style={{ display: "block" }}
          />
          <span
            style={{
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: 3,
              textTransform: "uppercase",
              color: "#6B675F",
            }}
          >
            Coming · UK · 2026
          </span>
        </div>

        {/* Headline */}
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div
            style={{
              fontSize: 92,
              fontWeight: 800,
              lineHeight: 1.02,
              letterSpacing: -3,
              color: "#111",
              maxWidth: 1000,
              display: "flex",
              flexWrap: "wrap",
            }}
          >
            <span>Renting in Britain is&nbsp;</span>
            <span
              style={{
                position: "relative",
                display: "flex",
                alignItems: "center",
              }}
            >
              <span style={{ color: "#111" }}>broken</span>
              <span
                style={{
                  position: "absolute",
                  left: -6,
                  right: -6,
                  top: "55%",
                  height: 8,
                  background: "#FF4D6D",
                  transform: "rotate(-2deg)",
                  borderRadius: 4,
                }}
              />
            </span>
            <span>.</span>
          </div>
          <div
            style={{
              fontSize: 92,
              fontWeight: 800,
              lineHeight: 1.02,
              letterSpacing: -3,
              color: "#2D5BFF",
            }}
          >
            We&apos;re listening first.
          </div>
        </div>

        {/* Footer line */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingTop: 28,
            borderTop: "2px solid #111",
          }}
        >
          <span style={{ fontSize: 20, color: "#6B675F" }}>
            Tenant protection, built slowly and carefully. Listening first. UK-wide.
          </span>
          <span style={{ fontSize: 18, color: "#2D5BFF", fontWeight: 700 }}>
            accqui.com
          </span>
        </div>
      </div>
    ),
    size,
  );
}
