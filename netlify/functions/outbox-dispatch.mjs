// Sprint 8B — the system's first clock.
//
// Netlify scheduled function: every 5 minutes, POST the internal dispatch
// route, which processes due email_outbox rows (bulk decisions, heard
// fan-out). This file is a thin trigger — all logic, auth, and the
// OUTBOX_ENABLED kill switch live in the route so they deploy with the app.
//
// DARK DEPLOY: with CRON_SECRET unset this no-ops loudly in the function
// log and the route would reject the call anyway (401). Nothing dispatches
// until the founder sets CRON_SECRET + OUTBOX_ENABLED in Netlify env.

export default async () => {
  const secret = process.env.CRON_SECRET;
  const base = process.env.URL || "https://accqui.com";
  if (!secret) {
    console.log("[outbox-dispatch] CRON_SECRET unset — dormant (dark deploy).");
    return;
  }
  try {
    const res = await fetch(`${base}/api/internal/outbox-dispatch`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[outbox-dispatch] ${res.status} ${body.slice(0, 500)}`);
  } catch (err) {
    console.error("[outbox-dispatch] trigger failed:", err);
  }
};

export const config = {
  schedule: "*/5 * * * *",
};
