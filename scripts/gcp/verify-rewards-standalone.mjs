#!/usr/bin/env node

import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const defaultStandalone = join(repositoryRoot, ".next", "standalone");
const textExtensions = new Set([".js", ".json", ".html", ".txt"]);

const forbiddenNames = [
  "NEXT_PUBLIC_REWARDS_SUPABASE_URL",
  "NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME",
  "REWARDS_SUPABASE_SERVICE_ROLE_KEY",
  "ACCQUI_REWARDS_SUPABASE_URL",
  "ACCQUI_REWARDS_SUPABASE_PUBLISHABLE_KEY",
];

const forbiddenValueNames = [
  ...forbiddenNames,
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
];

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else if (textExtensions.has(extname(entry.name))) files.push(path);
  }
  return files;
}

export async function verifyRewardsStandalone(
  directory,
  environment = process.env,
) {
  const target = resolve(directory);
  const info = await stat(target).catch(() => null);
  if (!info?.isDirectory()) {
    throw new Error(`Rewards standalone directory does not exist: ${target}`);
  }

  // Scan only executable Next output. outputFileTracing can copy repository
  // docs and tests beside it; those files are not part of the running image.
  const runtimeRoots = [
    join(target, "server.js"),
    join(target, "package.json"),
    join(target, ".next", "server"),
    join(target, ".next", "static"),
  ];
  const files = [];
  for (const root of runtimeRoots) {
    const current = await stat(root).catch(() => null);
    if (!current) continue;
    if (current.isDirectory()) files.push(...await walk(root));
    else files.push(root);
  }
  if (files.length === 0) {
    throw new Error(`No executable Next.js standalone files found in ${target}`);
  }

  const forbiddenValues = forbiddenValueNames
    .map((name) => environment[name]?.trim())
    .filter((value) => value && value.length >= 8);
  const violations = [];
  for (const path of files) {
    const source = await readFile(path, "utf8");
    const matchedNames = forbiddenNames.filter((name) => source.includes(name));
    const matchedValues = forbiddenValues.filter((value) => source.includes(value));
    const supabaseHosts = source.match(/https:\/\/[a-z0-9-]+\.supabase\.co/giu) ?? [];
    if (matchedNames.length || matchedValues.length || supabaseHosts.length) {
      violations.push({
        file: relative(target, path),
        names: matchedNames,
        configuredValues: matchedValues.length,
        supabaseHosts: [...new Set(supabaseHosts)],
      });
    }
  }
  if (violations.length) {
    throw new Error(
      `Rewards standalone contains Supabase configuration:\n${JSON.stringify(violations, null, 2)}`,
    );
  }
  return { filesScanned: files.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.argv[2] ?? defaultStandalone;
  const result = await verifyRewardsStandalone(directory);
  process.stdout.write(`Rewards standalone proof passed (${result.filesScanned} files scanned).\n`);
}
