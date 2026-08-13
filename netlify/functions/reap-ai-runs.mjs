// Netlify scheduled function: POST the internal AI-run reaper.
//
// It recovers runs stuck in RUNNING past the callback TTL, and — crucially —
// it is what stops a dispatched run whose provider outcome is unknown from ever
// being re-sent to Gemini. That function existed and was correct; nothing
// called it. This is the caller.
//
// A thin trigger only; auth and logic live in the route so they deploy with the
// app. It is NOT gated on the AI feature flag: turning AI off is exactly when
// stale RUNNING rows most need reaping.
//
// DARK DEPLOY: with CRON_SECRET unset this no-ops loudly and the route rejects
// the call anyway (401).

const handler = async () => {
  const secret = process.env.CRON_SECRET;
  const base = process.env.URL || "https://accqui.com";
  if (!secret) {
    console.log("[reap-ai-runs] CRON_SECRET unset — dormant (dark deploy).");
    return;
  }
  try {
    const res = await fetch(`${base}/api/internal/reap-ai-runs`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[reap-ai-runs] ${res.status} ${body.slice(0, 500)}`);
  } catch (err) {
    console.error("[reap-ai-runs] trigger failed:", err);
  }
};

export default handler;

export const config = {
  // Every 15 minutes. The callback TTL is 900s, so a run that is going to be
  // stale is stale within one window — and unlike the media reapers this one
  // gates model SPEND, which is worth checking more often than hourly. Offset
  // from :00 so it does not contend with the hourly jobs.
  schedule: "7,22,37,52 * * * *",
};
