// Netlify scheduled function: POST the internal Tenancy Documents cleanup, which
// reaps stuck in-flight documents, executes renter-requested purges, and sweeps
// the quarantine bucket for orphans and post-promotion leftovers. This file is a
// thin trigger; all logic + auth live in the route so they deploy with the app.
//
// It never erases a READY document on a schedule — purge is renter-initiated, and
// legal retention is unresolved.
//
// DARK DEPLOY: with CRON_SECRET unset this no-ops loudly and the route rejects the
// call anyway (401). Nothing is erased until CRON_SECRET is set in Netlify env
// (the same secret the other reapers use).

const handler = async () => {
  const secret = process.env.CRON_SECRET;
  const base = process.env.URL || "https://accqui.com";
  if (!secret) {
    console.log("[reap-documents] CRON_SECRET unset — dormant (dark deploy).");
    return;
  }
  try {
    const res = await fetch(`${base}/api/internal/reap-documents`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
    });
    const body = await res.text();
    console.log(`[reap-documents] ${res.status} ${body.slice(0, 500)}`);
  } catch (err) {
    console.error("[reap-documents] trigger failed:", err);
  }
};

export default handler;

export const config = {
  // Hourly, offset from the other jobs (media 43, review 17, ai 7/22/37/52).
  schedule: "51 * * * *",
};
