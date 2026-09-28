import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

export const REWARDS_STAGING_PROJECT_ID = "accqui-rewards-staging";
export const REWARDS_STAGING_TENANT_ID = "Accqui-Rewards-Stg-xa37s";

export function rewardsStagingTenantAuth() {
  const app = getApps().find((candidate) => candidate.name === "rewards-staging-fixtures")
    ?? initializeApp(
      { credential: applicationDefault(), projectId: REWARDS_STAGING_PROJECT_ID },
      "rewards-staging-fixtures",
    );
  return getAuth(app).tenantManager().authForTenant(REWARDS_STAGING_TENANT_ID);
}

export async function deleteIdentityIfPresent(admin, uid) {
  try {
    await admin.deleteUser(uid);
  } catch (error) {
    if (error?.code !== "auth/user-not-found") throw error;
  }
}

export async function identityExists(admin, uid) {
  try {
    await admin.getUser(uid);
    return true;
  } catch (error) {
    if (error?.code === "auth/user-not-found") return false;
    throw error;
  }
}
