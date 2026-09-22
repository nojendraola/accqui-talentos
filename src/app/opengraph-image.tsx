// Dynamic Open Graph image — Next 15's magic file. Rendered to PNG via next/og
// at request time, cached at the edge. Social shares (Twitter, LinkedIn, iMessage
// preview, Slack, etc.) will pull this 1200×630 image instead of nothing.

import { ImageResponse } from "next/og";
import { siteOrigin } from "@/lib/seo";

export const runtime = "edge";
export const alt =
  "Accqui Rent Rewards. Pay rent. Earn rewards. Book experiences.";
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
          background: "#0F111E",
          padding: 72,
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <img
            src={`${siteOrigin()}/logo-lockup-paper.png`}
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
              color: "#C7CAD3",
            }}
          >
            Rent Rewards · Events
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
              color: "#FFFFFF",
              maxWidth: 1080,
              display: "flex",
              flexWrap: "wrap",
            }}
          >
            <span>Pay rent. Earn rewards.</span>
          </div>
          <div
            style={{
              fontSize: 92,
              fontWeight: 800,
              lineHeight: 1.02,
              letterSpacing: -3,
              color: "#C7CAD3",
            }}
          >
            Book experiences.
          </div>
        </div>

        {/* Footer line */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingTop: 28,
            borderTop: "2px solid #454A5C",
          }}
        >
          <span style={{ fontSize: 20, color: "#C7CAD3" }}>
            Confirm eligible rent. Earn points. Use them locally or towards event tickets.
          </span>
          <span style={{ fontSize: 18, color: "#FFFFFF", fontWeight: 700 }}>
            accqui.com
          </span>
        </div>
      </div>
    ),
    size,
  );
}
