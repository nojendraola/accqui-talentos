import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const roots = [
  "src/app/account-deletion",
  "src/app/admin/rewards",
  "src/app/api/rewards",
  "src/app/app",
  "src/app/discover",
  "src/app/offers-desk",
  "src/app/partners",
  "src/app/rent-rewards",
  "src/app/scanner",
  "src/components/rewards",
  "src/lib/rewards",
  "src/lib/offers-desk",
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

  it("uses Identity Platform for the hosted Rent Rewards acceptance journey", () => {
    const acceptancePaths = [
      "scripts/staging/rewards-api-acceptance.mjs",
      "scripts/staging/rewards-identity-platform.mjs",
      "scripts/staging/rewards-web-hosted-smoke.mjs",
      "scripts/staging/rewards-web-rent-evidence-smoke.mjs",
      "scripts/staging/rewards-web-signup-smoke.mjs",
    ];
    const source = acceptancePaths
      .map((path) => readFileSync(path, "utf8"))
      .join("\n");
    expect(source).toMatch(/Accqui-Rewards-Stg-xa37s/);
    expect(source).toMatch(/identitytoolkit\.googleapis\.com/);
    expect(source).not.toMatch(/supabase/i);
  });

  it("does not prerender the excluded Move-In surface in a Rewards image", () => {
    const source = readFileSync("src/app/record/page.tsx", "utf8");
    expect(source).toMatch(/export const dynamic = ["']force-dynamic["']/);
  });
});
