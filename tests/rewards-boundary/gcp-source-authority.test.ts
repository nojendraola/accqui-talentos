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

const sharedRewardsReachableFiles = [
  "src/app/layout.tsx",
  "src/proxy.ts",
  "src/app/auth/actions.ts",
  "src/lib/auth/browser-identity-mode.ts",
  "src/lib/account/profile.ts",
  "src/lib/portal/selector.ts",
  "src/lib/supabase/client.ts",
  "src/lib/supabase/product-config.ts",
  "src/lib/supabase/product-admin-config.ts",
];

const rewardsSpecificSupabaseConfiguration =
  /NEXT_PUBLIC_REWARDS_SUPABASE|REWARDS_SUPABASE_SERVICE_ROLE_KEY|ACCQUI_REWARDS_SUPABASE/i;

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

  it("contains no Rewards-specific Supabase configuration in shared reachable modules", () => {
    const violations = sharedRewardsReachableFiles.filter((path) =>
      rewardsSpecificSupabaseConfiguration.test(readFileSync(path, "utf8")),
    );
    expect(violations).toEqual([]);
  });

  it("gates the shared root layout before Supabase preconnect or hash recovery", () => {
    const source = readFileSync("src/app/layout.tsx", "utf8");
    expect(source).toMatch(/browserIdentityUsesSupabase\(browserIdentityMode\(\)\)/);
    expect(source).toMatch(/if \(usesSupabaseIdentity\)[\s\S]*productSupabasePublicConfig/);
    expect(source).toMatch(/usesSupabaseIdentity && <HashSessionHandler/);
  });

  it("exits the shared proxy before creating a Supabase client in Identity Platform mode", () => {
    const source = readFileSync("src/proxy.ts", "utf8");
    const identityExit = source.indexOf(
      'if (browserIdentityMode() === "identity-platform") return response;',
    );
    const configRead = source.indexOf("productSupabasePublicConfig()", identityExit);
    const clientCreation = source.indexOf("createServerClient(", identityExit);
    expect(identityExit).toBeGreaterThan(-1);
    expect(configRead).toBeGreaterThan(identityExit);
    expect(clientCreation).toBeGreaterThan(identityExit);
  });

  it("keeps shared auth and profile compatibility fail-closed on Rewards", () => {
    const actions = readFileSync("src/app/auth/actions.ts", "utf8");
    const profile = readFileSync("src/lib/account/profile.ts", "utf8");
    const selector = readFileSync("src/lib/portal/selector.ts", "utf8");
    const publicConfig = readFileSync("src/lib/supabase/product-config.ts", "utf8");
    const adminConfig = readFileSync("src/lib/supabase/product-admin-config.ts", "utf8");

    expect(actions).toMatch(/browserIdentityMode\(\) !== "supabase"/);
    expect(actions).toMatch(/browserIdentityUsesSupabase\(mode\)/);
    expect(profile).not.toMatch(rewardsSpecificSupabaseConfiguration);
    expect(selector).not.toMatch(rewardsSpecificSupabaseConfiguration);
    expect(publicConfig).toMatch(/surface === "rewards"[\s\S]*throw new Error/);
    expect(adminConfig).toMatch(/surface === "rewards"[\s\S]*throw new Error/);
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
