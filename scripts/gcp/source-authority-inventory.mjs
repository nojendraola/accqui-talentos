#!/usr/bin/env node

import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sourceRoot = join(root, "src");
const supportedExtensions = new Set([".ts", ".tsx", ".js", ".jsx"]);

const categories = [
  ["auth", /\.auth\b|auth\.(?:getUser|getSession|signIn|signOut|admin)\b/],
  ["storage", /\.storage\b|storage\.(?:from|upload|download|remove)\b/],
  ["database", /\.(?:from|rpc)\s*\(/],
  ["realtime", /\.(?:channel|removeChannel)\s*\(/],
  ["functions", /\.functions\b|functions\.invoke\b/],
];

const couplingPattern =
  /@supabase\/|@\/lib\/supabase|\.\/supabase|\.\.\/supabase|\bsupabase\b|NEXT_PUBLIC_SUPABASE_|SUPABASE_SERVICE_ROLE_KEY/;

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else if (supportedExtensions.has(extname(entry.name))) files.push(path);
  }

  return files;
}

function classify(contents) {
  const matched = categories
    .filter(([, pattern]) => pattern.test(contents))
    .map(([name]) => name);

  return matched.length > 0 ? matched : ["client-or-config"];
}

const files = await walk(sourceRoot);
const coupled = [];

for (const file of files) {
  const contents = await readFile(file, "utf8");
  if (!couplingPattern.test(contents)) continue;

  coupled.push({
    file: relative(root, file),
    categories: classify(contents),
  });
}

coupled.sort((a, b) => a.file.localeCompare(b.file));

const counts = Object.fromEntries(
  categories.map(([name]) => [
    name,
    coupled.filter(({ categories: values }) => values.includes(name)).length,
  ]),
);
counts["client-or-config"] = coupled.filter(({ categories: values }) =>
  values.includes("client-or-config"),
).length;

const report = {
  generatedAt: new Date().toISOString(),
  sourceFilesScanned: files.length,
  directlyCoupledFiles: coupled.length,
  counts,
  files: coupled,
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
