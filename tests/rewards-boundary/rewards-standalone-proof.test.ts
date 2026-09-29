import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { verifyRewardsStandalone } from "../../scripts/gcp/verify-rewards-standalone.mjs";

async function standalone(contents: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "accqui-rewards-standalone-"));
  await mkdir(join(directory, ".next", "server"), { recursive: true });
  await writeFile(join(directory, "server.js"), contents, "utf8");
  await writeFile(join(directory, "package.json"), "{}", "utf8");
  return directory;
}

describe("Rewards standalone Supabase proof", () => {
  it("accepts an executable artifact without Rewards Supabase configuration", async () => {
    const directory = await standalone("const authority = 'identity-platform';");
    await expect(verifyRewardsStandalone(directory, { NODE_ENV: "test" })).resolves.toMatchObject({
      filesScanned: 2,
    });
  });

  it("rejects Rewards-specific Supabase environment names", async () => {
    const directory = await standalone("process.env.NEXT_PUBLIC_REWARDS_SUPABASE_URL");
    await expect(verifyRewardsStandalone(directory, { NODE_ENV: "test" })).rejects.toThrow(
      /NEXT_PUBLIC_REWARDS_SUPABASE_URL/,
    );
  });

  it("rejects embedded Supabase hosts and configured credential values", async () => {
    const directory = await standalone("https://project-ref.supabase.co secret-sentinel-value");
    await expect(verifyRewardsStandalone(directory, {
      NODE_ENV: "test",
      SUPABASE_SERVICE_ROLE_KEY: "secret-sentinel-value",
    })).rejects.toThrow(/Supabase configuration/);
  });
});
