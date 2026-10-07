"use client";

export default function GlobalError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  // Root-layout errors cannot depend on that layout's styles, providers or fonts.
  return <html lang="en"><body style={{ margin: 0, background: "#f7f5ef", color: "#0f111e", fontFamily: "Arial, sans-serif" }}>
    <main style={{ maxWidth: 640, margin: "8vh auto", padding: 24 }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Root fallback must not depend on an image provider. */}
      <img src="/accqui-logo.svg" alt="Accqui" width={127} height={40} />
      <h1>We couldn’t load Accqui.</h1>
      <p>Please retry. If you were paying or redeeming, check your confirmation or contact support before trying that action again.</p>
      <button type="button" onClick={retry} style={{ background: "#0f111e", color: "white", border: 0, padding: "14px 24px", borderRadius: 24, fontSize: 16, cursor: "pointer" }}>Try again</button>
      <p><a href="/support">Contact support</a></p>
    </main>
  </body></html>;
}
