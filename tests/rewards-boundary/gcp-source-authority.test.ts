import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const roots = [
  "src/app/admin/rewards",
  "src/app/partners",
  "src/app/rent-rewards",
  "src/components/rewards",
  "src/lib/rewards",
];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory()
      ? sourceFiles(path)
      : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("Rent Rewards GCP source authority", () => {
  it("contains no Supabase runtime import, client or environment dependency", () => {
    const violations = roots.flatMap(sourceFiles).flatMap((path) => {
      const source = readFileSync(path, "utf8");
      return /@\/lib\/supabase|@supabase\/|supabase(?:Admin|Server|Browser)|NEXT_PUBLIC_REWARDS_SUPABASE|REWARDS_SUPABASE_SERVICE_ROLE_KEY/i.test(source)
        ? [path]
        : [];
    });
    expect(violations).toEqual([]);
  });
});
