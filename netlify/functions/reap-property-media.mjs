// Legacy Netlify trigger retained for rollback. Google Cloud Scheduler owns
// the production schedule after the GCP cutover. The route removes abandoned
// photo uploads without touching READY or QUARANTINED evidence.
//
// It never touches READY evidence, and never touches QUARANTINED bytes — those
// are erased through the purge path, which is a decision, not a chore.
//
// DARK DEPLOY: with CRON_SECRET unset this no-ops loudly and the route rejects
// the call anyway (401). Nothing is deleted until CRON_SECRET is set in Netlify
// env (the same secret the outbox dispatcher and review-photo reaper use).

const handler = async () => {
  const secret = process.env.CRON_SECRET;
  const base = process.env.URL || "https://accqui.com";
  if (!secret) {
    console.log("[reap-property-media] CRON_SECRET unset — dormant (dark deploy).");
    return;
  }
  try {
    const res = await fetch(`${base}/api/internal/reap-property-media`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[reap-property-media] ${res.status} ${body.slice(0, 500)}`);
  } catch (err) {
    console.error("[reap-property-media] trigger failed:", err);
  }
};

export default handler;
