// One-shot migrator. Runs as ticketing_owner, never from the serving container.
// Applies every numbered file in db/ once, in order, and records it.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "db");

export async function migrate(connectionString) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(`create table if not exists public.ticketing_migrations (
      name text primary key, applied_at timestamptz not null default now())`);
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    const applied = [];
    for (const name of files) {
      const { rowCount } = await client.query("select 1 from public.ticketing_migrations where name = $1", [name]);
      if (rowCount > 0) continue;
      await client.query(await readFile(join(dir, name), "utf8"));
      await client.query("insert into public.ticketing_migrations (name) values ($1)", [name]);
      applied.push(name);
    }
    return { applied, skipped: files.length - applied.length };
  } finally {
    await client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is required"); process.exit(1); }
  migrate(url).then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error(e.message); process.exit(1); });
}
