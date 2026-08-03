// Netlify scheduled function: hourly, POST the internal reaper route, which
// deletes abandoned review photo uploads (never-submitted rows + their storage
// objects, past a 24h TTL) and prunes stale rate-limit counters. This file is a
// thin trigger — all logic + auth live in the route so they deploy with the app.
//
// DARK DEPLOY: with CRON_SECRET unset this no-ops loudly and the route rejects
// the call anyway (401). Nothing is deleted until the founder sets CRON_SECRET
// in Netlify env (the same secret the outbox dispatcher already uses).

const handler = async () => {
  const secret = process.env.CRON_SECRET;
  const base = process.env.URL || "https://accqui.com";
  if (!secret) {
    console.log("[reap-review-photos] CRON_SECRET unset — dormant (dark deploy).");
    return;
  }
  try {
    const res = await fetch(`${base}/api/internal/reap-review-photos`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[reap-review-photos] ${res.status} ${body.slice(0, 500)}`);
  } catch (err) {
    console.error("[reap-review-photos] trigger failed:", err);
  }
};

export default handler;

export const config = {
  // Hourly — with the route's internal drain loop this converges on a backlog
  // and processes oldest orphans first.
  schedule: "17 * * * *",
};
