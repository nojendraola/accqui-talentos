#!/usr/bin/env node

/**
 * Plan or provision the two empty, disabled Identity Platform tenants used by
 * the isolated Careers and Rent Rewards staging surfaces.
 *
 * The command is read-only unless --apply is supplied. It never imports,
 * enables, links, deletes or lists users, and it refuses to repair an existing
 * tenant whose security posture differs from the contract.
 */

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DESIRED_TENANTS = Object.freeze([
  Object.freeze({ product: "careers", displayName: "Accqui-Careers-Stg" }),
  Object.freeze({ product: "rewards", displayName: "Accqui-Rewards-Stg" }),
]);

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}`);
  return value;
}

export function tenantId(tenant) {
  return tenant?.name?.split("/").at(-1) ?? "";
}

export function assessDisabledTenant(tenant) {
  const permissions = tenant?.client?.permissions ?? {};
  const checks = {
    authenticationDisabled: tenant?.disableAuth === true,
    passwordSignupDisabled: tenant?.allowPasswordSignup !== true,
    emailLinkSigninDisabled: tenant?.enableEmailLinkSignin !== true,
    clientSignupDisabled: permissions.disabledUserSignup === true,
    clientDeletionDisabled: permissions.disabledUserDeletion === true,
  };
  return { checks, ready: Object.values(checks).every(Boolean) };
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
  if (!response.ok) {
    const message = payload?.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`${method} ${path} failed: ${message}`);
  }
  return payload;
}

async function listTenants(token, projectId) {
  const payload = await request({
    token,
    projectId,
    path: `/v2/projects/${projectId}/tenants?pageSize=1000`,
  });
  return payload.tenants ?? [];
}

function safeTenant(tenant) {
  const assessment = assessDisabledTenant(tenant);
  return {
    tenantId: tenantId(tenant),
    displayName: tenant.displayName,
    ...assessment,
  };
}

async function main() {
  const projectId = argument("--project", "accqui-rewards-staging");
  const apply = process.argv.includes("--apply");
  if (projectId !== "accqui-rewards-staging") {
    throw new Error("This provisioner is restricted to accqui-rewards-staging.");
  }

  const token = execFileSync("gcloud", ["auth", "print-access-token"], {
    encoding: "utf8",
  }).trim();
  if (!token) throw new Error("gcloud returned an empty access token.");

  const configPath = `/admin/v2/projects/${projectId}/config`;
  let config = await request({ token, projectId, path: configPath });
  let tenants = config.multiTenant?.allowTenants ? await listTenants(token, projectId) : [];

  const byDisplayName = new Map(tenants.map((tenant) => [tenant.displayName, tenant]));
  const existing = DESIRED_TENANTS
    .map(({ displayName }) => byDisplayName.get(displayName))
    .filter(Boolean);
  const missing = DESIRED_TENANTS.filter(({ displayName }) => !byDisplayName.has(displayName));

  if (!apply) {
    process.stdout.write(`${JSON.stringify({
      mode: "plan",
      projectId,
      multiTenancyEnabled: config.multiTenant?.allowTenants === true,
      existing: existing.map(safeTenant),
      missing: missing.map(({ product, displayName }) => ({ product, displayName })),
    }, null, 2)}\n`);
    return;
  }

  for (const tenant of existing) {
    const assessment = assessDisabledTenant(tenant);
    if (!assessment.ready) {
      throw new Error(`Existing tenant ${tenant.displayName} does not satisfy the disabled staging contract.`);
    }
  }

  if (config.multiTenant?.allowTenants !== true) {
    config = await request({
      token,
      projectId,
      path: `${configPath}?updateMask=multiTenant.allowTenants`,
      method: "PATCH",
      body: { multiTenant: { allowTenants: true } },
    });
    if (config.multiTenant?.allowTenants !== true) {
      throw new Error("Identity Platform multi-tenancy did not become enabled.");
    }
  }

  for (const desired of missing) {
    const created = await request({
      token,
      projectId,
      path: `/v2/projects/${projectId}/tenants`,
      method: "POST",
      body: {
        displayName: desired.displayName,
        allowPasswordSignup: false,
        enableEmailLinkSignin: false,
        disableAuth: true,
      },
    });
    await request({
      token,
      projectId,
      path: `/v2/${created.name}?updateMask=client`,
      method: "PATCH",
      body: {
        name: created.name,
        client: {
          permissions: {
            disabledUserSignup: true,
            disabledUserDeletion: true,
          },
        },
      },
    });
  }

  tenants = await listTenants(token, projectId);
  const verified = DESIRED_TENANTS.map(({ displayName }) => {
    const tenant = tenants.find((candidate) => candidate.displayName === displayName);
    if (!tenant) throw new Error(`Tenant ${displayName} is missing after provisioning.`);
    const safe = safeTenant(tenant);
    if (!safe.ready) throw new Error(`Tenant ${displayName} failed disabled-state verification.`);
    return safe;
  });

  process.stdout.write(`${JSON.stringify({
    mode: "applied",
    projectId,
    multiTenancyEnabled: true,
    tenants: verified,
  }, null, 2)}\n`);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
