#!/usr/bin/env node

/**
 * Compare Supabase Auth identities with Identity Platform without printing PII.
 *
 * The source query returns identity fields only into this process. Output is
 * restricted to aggregate counts, so emails, UIDs and provider subjects never
 * enter terminal output or checked-in artifacts.
 *
 * Usage:
 *   node scripts/gcp/identity-collision-report.mjs \
 *     --supabase-project-ref kslhjgbvivxtgbeikpsr \
 *     --supabase-token-file /secure/path/to/access-token \
 *     --gcp-project accqui-rewards-production \
 *     --staging-tenant Accqui-Staging-fwi9x
 */

import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const SOURCE_QUERY = `
  select
    u.id::text as source_uid,
    lower(btrim(u.email)) as normalized_email,
    u.encrypted_password is not null
      and u.encrypted_password <> '' as has_password,
    i.provider,
    coalesce(
      to_jsonb(i)->>'provider_id',
      i.identity_data->>'sub'
    ) as provider_subject
  from auth.users u
  left join auth.identities i on i.user_id = u.id
  order by u.id, i.provider;
`;

function parseArguments(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value || value.startsWith("--")) {
      throw new Error(`Invalid or incomplete argument: ${key ?? "<missing>"}`);
    }
    args.set(key, value);
    index += 1;
  }
  return args;
}

async function supabaseToken(args) {
  const direct = process.env.SUPABASE_ACCESS_TOKEN?.trim();
  if (direct) return direct;

  const path = args.get("--supabase-token-file")
    ?? process.env.SUPABASE_ACCESS_TOKEN_FILE;
  if (!path) {
    throw new Error(
      "Set SUPABASE_ACCESS_TOKEN or provide --supabase-token-file.",
    );
  }

  const token = (await readFile(path, "utf8")).trim();
  if (!token) throw new Error("The Supabase access-token file is empty.");
  return token;
}

async function sourceRows({ projectRef, token }) {
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${projectRef}/database/query/read-only`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: SOURCE_QUERY }),
    },
  );

  if (!response.ok) {
    const message = (await response.text()).slice(0, 1_000);
    throw new Error(`Supabase read-only query failed (${response.status}): ${message}`);
  }

  const rows = await response.json();
  if (!Array.isArray(rows)) {
    throw new Error("Supabase returned an unexpected query response.");
  }
  return rows;
}

async function identityPlatformAccounts({ projectId, token, tenantId }) {
  const accounts = [];
  let nextPageToken;

  do {
    const scope = tenantId
      ? `/v1/projects/${projectId}/tenants/${tenantId}`
      : `/v1/projects/${projectId}`;
    const query = new URLSearchParams({ maxResults: "1000" });
    if (nextPageToken) query.set("nextPageToken", nextPageToken);

    const response = await fetch(
      `https://identitytoolkit.googleapis.com${scope}/accounts:batchGet?${query}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-goog-user-project": projectId,
        },
      },
    );

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = payload?.error?.message ?? JSON.stringify(payload);
      throw new Error(
        `Identity Platform account query failed (${response.status}): ${message}`,
      );
    }

    accounts.push(...(payload.users ?? []));
    nextPageToken = payload.nextPageToken;
  } while (nextPageToken);

  return accounts;
}

function normalizedProvider(provider) {
  const mapping = {
    google: "google.com",
    apple: "apple.com",
    facebook: "facebook.com",
    github: "github.com",
    twitter: "twitter.com",
  };
  return mapping[provider] ?? provider;
}

function aggregateSource(rows) {
  const users = new Map();

  for (const row of rows) {
    if (!users.has(row.source_uid)) {
      users.set(row.source_uid, {
        uid: row.source_uid,
        email: row.normalized_email || null,
        hasPassword: row.has_password === true,
        providers: new Set(),
      });
    }

    const user = users.get(row.source_uid);
    if (row.provider && row.provider !== "email" && row.provider_subject) {
      user.providers.add(
        `${normalizedProvider(row.provider)}:${row.provider_subject}`,
      );
    }
  }

  return [...users.values()];
}

function targetIndexes(accounts) {
  const uids = new Set();
  const emails = new Set();
  const providers = new Set();

  for (const account of accounts) {
    if (account.localId) uids.add(account.localId);
    if (account.email) emails.add(account.email.trim().toLowerCase());
    for (const provider of account.providerUserInfo ?? []) {
      if (provider.providerId && provider.rawId) {
        providers.add(`${provider.providerId}:${provider.rawId}`);
      }
    }
  }

  return { uids, emails, providers };
}

function collisionSummary(sourceUsers, targetAccounts) {
  const target = targetIndexes(targetAccounts);
  let uid = 0;
  let normalizedEmail = 0;
  let providerSubject = 0;
  let any = 0;

  for (const source of sourceUsers) {
    const uidCollision = target.uids.has(source.uid);
    const emailCollision = Boolean(source.email && target.emails.has(source.email));
    const providerCollision = [...source.providers].some((provider) =>
      target.providers.has(provider));

    uid += Number(uidCollision);
    normalizedEmail += Number(emailCollision);
    providerSubject += Number(providerCollision);
    any += Number(uidCollision || emailCollision || providerCollision);
  }

  return {
    targetAccounts: targetAccounts.length,
    sourceAccountsWithAnyCollision: any,
    uidCollisions: uid,
    normalizedEmailCollisions: normalizedEmail,
    providerSubjectCollisions: providerSubject,
  };
}

function sourceSummary(sourceUsers) {
  const emailCounts = new Map();
  for (const source of sourceUsers) {
    if (source.email) {
      emailCounts.set(source.email, (emailCounts.get(source.email) ?? 0) + 1);
    }
  }

  return {
    accounts: sourceUsers.length,
    passwordAccounts: sourceUsers.filter((source) => source.hasPassword).length,
    accountsWithProviderSubjects: sourceUsers.filter(
      (source) => source.providers.size > 0,
    ).length,
    missingEmail: sourceUsers.filter((source) => !source.email).length,
    accountsInDuplicateEmailGroups: sourceUsers.filter(
      (source) => source.email && (emailCounts.get(source.email) ?? 0) > 1,
    ).length,
  };
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const supabaseProjectRef = args.get("--supabase-project-ref");
  const gcpProject = args.get("--gcp-project") ?? "accqui-rewards-production";
  const stagingTenant = args.get("--staging-tenant");

  if (!supabaseProjectRef || !/^[a-z0-9]{20}$/.test(supabaseProjectRef)) {
    throw new Error("Provide a valid --supabase-project-ref.");
  }
  if (!stagingTenant) throw new Error("Provide --staging-tenant.");

  const [sourceToken, gcpToken] = await Promise.all([
    supabaseToken(args),
    Promise.resolve(execFileSync("gcloud", ["auth", "print-access-token"], {
      encoding: "utf8",
    }).trim()),
  ]);

  const [rows, projectAccounts, tenantAccounts] = await Promise.all([
    sourceRows({ projectRef: supabaseProjectRef, token: sourceToken }),
    identityPlatformAccounts({ projectId: gcpProject, token: gcpToken }),
    identityPlatformAccounts({
      projectId: gcpProject,
      token: gcpToken,
      tenantId: stagingTenant,
    }),
  ]);

  const sourceUsers = aggregateSource(rows);
  process.stdout.write(`${JSON.stringify({
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    piiIncluded: false,
    source: sourceSummary(sourceUsers),
    collisions: {
      projectDefaultNamespace: collisionSummary(sourceUsers, projectAccounts),
      stagingTenant: collisionSummary(sourceUsers, tenantAccounts),
    },
  }, null, 2)}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
