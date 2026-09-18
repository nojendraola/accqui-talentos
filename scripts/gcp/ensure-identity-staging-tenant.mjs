#!/usr/bin/env node

/**
 * Create the empty Identity Platform tenant used for Supabase import rehearsals.
 * Existing project-level/mobile identities are outside this tenant and are not
 * read, changed or linked by this script.
 */

import { execFileSync } from "node:child_process";

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${name}`);
  }
  return value;
}

async function request({ token, projectId, path, method = "GET", body }) {
  const response = await fetch(`https://identitytoolkit.googleapis.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "x-goog-user-project": projectId,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

async function main() {
  const projectId = argument("--project", "accqui-rewards-production");
  const displayName = argument("--display-name", "Accqui-Staging");

  const token = execFileSync("gcloud", ["auth", "print-access-token"], {
    encoding: "utf8",
  }).trim();
  if (!token) throw new Error("gcloud returned an empty access token.");

  const configPath = `/admin/v2/projects/${projectId}/config`;
  const config = await request({ token, projectId, path: configPath });
  if (!config.response.ok) {
    const message = config.payload?.error?.message ?? JSON.stringify(config.payload);
    throw new Error(`Identity Platform config request failed (${config.response.status}): ${message}`);
  }

  if (config.payload?.multiTenant?.allowTenants !== true) {
    const enabled = await request({
      token,
      projectId,
      path: `${configPath}?updateMask=multiTenant.allowTenants`,
      method: "PATCH",
      body: { multiTenant: { allowTenants: true } },
    });
    if (!enabled.response.ok) {
      const message = enabled.payload?.error?.message ?? JSON.stringify(enabled.payload);
      throw new Error(`Identity Platform multi-tenancy enablement failed (${enabled.response.status}): ${message}`);
    }
  }

  const tenantsPath = `/v2/projects/${projectId}/tenants`;
  const listed = await request({ token, projectId, path: `${tenantsPath}?pageSize=1000` });
  if (!listed.response.ok) {
    const message = listed.payload?.error?.message ?? JSON.stringify(listed.payload);
    throw new Error(`Identity Platform tenant list failed (${listed.response.status}): ${message}`);
  }

  let tenant = (listed.payload.tenants ?? []).find(
    (candidate) => candidate.displayName === displayName,
  );

  if (!tenant) {
    const created = await request({
      token,
      projectId,
      path: tenantsPath,
      method: "POST",
      body: {
        displayName,
        allowPasswordSignup: true,
        enableEmailLinkSignin: false,
        disableAuth: false,
      },
    });
    if (!created.response.ok) {
      const message = created.payload?.error?.message ?? JSON.stringify(created.payload);
      throw new Error(`Identity Platform tenant creation failed (${created.response.status}): ${message}`);
    }
    tenant = created.payload;
  }

  process.stdout.write(`${JSON.stringify({
    name: tenant.name,
    tenantId: tenant.name?.split("/").at(-1),
    displayName: tenant.displayName,
    allowPasswordSignup: tenant.allowPasswordSignup,
    enableEmailLinkSignin: tenant.enableEmailLinkSignin,
    disableAuth: tenant.disableAuth,
  }, null, 2)}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
