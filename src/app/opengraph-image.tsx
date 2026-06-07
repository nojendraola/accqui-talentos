// Dynamic Open Graph image — Next 15's magic file. Rendered to PNG via next/og
// at request time, cached at the edge. Social shares (Twitter, LinkedIn, iMessage
// preview, Slack, etc.) will pull this 1200×630 image instead of nothing.

import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt =
  "Accqui — Renting in Britain is broken. We're fixing it.";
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
        {/* Lockup — real PNG icon + wordmark + tagline.
            next/og's edge runtime fetches the URL at render-time; we serve
            from the same domain so it's CDN-warm and adds no measurable
            latency to OG generation. */}
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="https://accqui.com/icon-192.png"
            alt="Accqui"
            width={56}
            height={56}
            style={{ borderRadius: 12, display: "block" }}
          />
          <span
            style={{
              fontSize: 32,
              fontWeight: 800,
              letterSpacing: -1,
              color: "#111",
            }}
          >
            accqui
          </span>
          <span style={{ fontSize: 32, color: "#2D5BFF" }}>.</span>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: 3,
              textTransform: "uppercase",
              color: "#6B675F",
              marginLeft: 16,
            }}
          >
            Coming · Leeds · 2026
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
            We&apos;re fixing it.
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
            A movement, a method, and a tool — for 11M UK tenants.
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
