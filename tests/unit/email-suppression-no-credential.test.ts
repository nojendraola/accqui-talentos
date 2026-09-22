// A deployment with no service-role credential can look up NOTHING.
//
// Its own file, with the admin client deliberately NOT mocked, because the
// throw comes from the real `supabaseAdmin()`. This is the exact case the
// Events ticket route defers on: without a credential the old code answered
// "not suppressed" and would have sent.

import { afterEach, describe, expect, it, vi } from "vitest";

import { isSuppressed, suppressionStatus } from "@/lib/email/suppression";

describe("suppression with no service-role credential", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is unavailable, not an empty list", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    await expect(suppressionStatus("ola@accqui.com")).resolves.toBe("unavailable");
    // And the old boolean contract is untouched for every other caller.
    await expect(isSuppressed("ola@accqui.com")).resolves.toBe(false);
  });
});
