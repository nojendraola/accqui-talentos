import { pathToFileURL } from "node:url";

// Deterministic Cloud Run URL: exact service + independently verified staging
// project number + region. No wildcard/hash guesses or alternate ports.
export const CLUB_ISOLATED_WEB_ORIGIN = "https://accqui-club-web-e2e-20261001-872601241637.europe-west2.run.app";

// Build-only contract. This cannot create services, grant IAM, enable Auth or
// restore fixtures. Runtime configuration and browser acceptance are separate.
export function verifyClubIsolatedWebBuild(env) {
  const fail = () => { throw new Error("Isolated Rewards web build contract refused."); };
  const matches = (pattern, value) => typeof value === "string" && pattern.exec(value)?.[0] === value;
  if (env.PROJECT_ID !== "accqui-rewards-staging") fail();
  if (!matches(/^[a-f0-9]{40}$/, env.SOURCE_REVISION)) fail();
  if (env.PRODUCT_SURFACE !== "rewards") fail();
  if (env.IDENTITY_MODE !== "identity-platform") fail();
  if (env.AUTH_TENANT !== "Accqui-Club-E2E-mcr54") fail();
  let origin;
  try { origin = new URL(env.SITE_URL); } catch { fail(); }
  if (env.SITE_URL !== CLUB_ISOLATED_WEB_ORIGIN || origin.origin !== env.SITE_URL ||
      origin.protocol !== "https:" || origin.port || origin.username || origin.password) fail();
  if (!matches(/^[1-9]\d{0,15}$/, env.IDENTITY_KEY_VERSION)) fail();
  if (!matches(/^[1-9]\d{0,15}$/, env.ACTION_KEY_VERSION)) fail();
  if (!matches(/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/, env.GOOGLE_CLIENT_ID)) fail();
  for (const name of ["FINANCIAL_WRITES", "REDEMPTIONS", "RENT_EVIDENCE", "ACCOUNT_DELETION",
    "PARTNER_INVITATIONS", "PARTNER_PROVISIONING", "RENTER_CLUB", "REFERRAL_ATTRIBUTION", "VISIT_CHECKIN"]) {
    if (env[`REWARDS_${name}_ENABLED`] !== "false") fail();
  }
  return { sourceRevision: env.SOURCE_REVISION, siteOrigin: origin.origin, tenant: env.AUTH_TENANT };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    verifyClubIsolatedWebBuild(process.env);
    console.log("Isolated Rewards web build contract accepted; deploy and features remain off.");
  } catch {
    console.error("Isolated Rewards web build contract refused.");
    process.exitCode = 1;
  }
}
