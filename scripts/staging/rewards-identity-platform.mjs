import { execFileSync } from "node:child_process";

export const REWARDS_STAGING_PROJECT_ID = "accqui-rewards-staging";
export const REWARDS_STAGING_TENANT_ID = "Accqui-Rewards-Stg-xa37s";

const API_ROOT = `https://identitytoolkit.googleapis.com/v1/projects/${REWARDS_STAGING_PROJECT_ID}/tenants/${REWARDS_STAGING_TENANT_ID}`;

function localAccessToken() {
  const account = process.env.ACCQUI_GCLOUD_ACCOUNT?.trim();
  const accessToken = execFileSync(
    "gcloud",
    ["auth", "print-access-token", ...(account ? [`--account=${account}`] : [])],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  ).trim();
  if (!accessToken) throw new Error("The authenticated gcloud session returned no access token");
  return accessToken;
}

async function request(path, { method = "GET", body } = {}) {
  const response = await fetch(`${API_ROOT}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${localAccessToken()}`,
      "x-goog-user-project": REWARDS_STAGING_PROJECT_ID,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Identity Platform fixture request failed with status ${response.status}`);
    error.code = payload?.error?.message === "USER_NOT_FOUND" ? "auth/user-not-found" : "auth/internal-error";
    throw error;
  }
  return payload;
}

export function rewardsStagingTenantAuth() {
  return Object.freeze({
    async createUser({ uid, email, password, emailVerified = false, disabled = false }) {
      return request("/accounts", {
        method: "POST",
        body: { localId: uid, email, password, emailVerified, disabled },
      });
    },
    async deleteUser(uid) {
      await request("/accounts:delete", { method: "POST", body: { localId: uid } });
    },
    async getUser(uid) {
      const payload = await request("/accounts:lookup", {
        method: "POST",
        body: { localId: [uid] },
      });
      const user = payload.users?.[0];
      if (!user) {
        const error = new Error("Identity Platform user not found");
        error.code = "auth/user-not-found";
        throw error;
      }
      return { uid: user.localId, email: user.email, disabled: Boolean(user.disabled) };
    },
    async listUsers(maxResults = 1000, pageToken) {
      const query = new URLSearchParams({ maxResults: String(maxResults) });
      if (pageToken) query.set("nextPageToken", pageToken);
      const payload = await request(`/accounts:batchGet?${query}`);
      return {
        users: (payload.users ?? []).map((user) => ({
          uid: user.localId,
          email: user.email,
          disabled: Boolean(user.disabled),
        })),
        pageToken: payload.nextPageToken,
      };
    },
  });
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
