// The talent-domain model seam.
//
// These tests exist because the seam's whole job is to decide WHICH VENDOR gets
// billed and WHICH MODEL STRING is sent. Both are silent failures if wrong: a
// bare alias sent to Vertex 404s, and a provider that quietly falls back would
// bill the wrong vendor while looking healthy. So the assertions are about
// identity and refusal, not about plumbing.

import { describe, it, expect, afterEach, vi } from "vitest";

// This suite verifies provider/model selection, not either vendor's credential
// discovery. Constructing the real Vertex SDK starts asynchronous ADC lookup on
// newer Node runtimes, which can reject after an otherwise synchronous test has
// completed. Keep the unit boundary honest and deterministic.
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {};
  },
}));

vi.mock("@anthropic-ai/vertex-sdk", () => ({
  AnthropicVertex: class {
    messages = {};
  },
}));

import {
  isTalentAiConfigured,
  missingConfig,
  resolveTalentAi,
} from "@/lib/ai/provider";

const KEYS = [
  "TALENT_AI_PROVIDER",
  "TALENT_AI_VERTEX_PROJECT",
  "TALENT_AI_VERTEX_REGION",
  "ANTHROPIC_API_KEY",
] as const;

const original = Object.fromEntries(
  KEYS.map((k) => [k, process.env[k]]),
) as Record<string, string | undefined>;

afterEach(() => {
  for (const k of KEYS) {
    if (original[k] === undefined) delete process.env[k];
    else process.env[k] = original[k];
  }
});

function setEnv(env: Partial<Record<(typeof KEYS)[number], string | undefined>>) {
  for (const k of KEYS) {
    if (k in env) {
      const v = env[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe("talent AI provider seam", () => {
  it("defaults to the direct API with the bare model alias", () => {
    setEnv({
      TALENT_AI_PROVIDER: undefined,
      ANTHROPIC_API_KEY: "sk-ant-test",
    });
    const { client, model } = resolveTalentAi();
    // The first-party API takes the bare alias.
    expect(model).toBe("claude-sonnet-4-5");
    expect(client.messages).toBeDefined();
  });

  it("addresses Vertex with the @-separated dated snapshot, not the alias", () => {
    setEnv({
      TALENT_AI_PROVIDER: "vertex",
      TALENT_AI_VERTEX_PROJECT: "proj",
      TALENT_AI_VERTEX_REGION: "us-east5",
    });
    const { client, model } = resolveTalentAi();
    // Measured against the live API: the hyphenated `-20250929` form 404s.
    expect(model).toBe("claude-sonnet-4-5@20250929");
    expect(model).toContain("@");
    expect(client.messages).toBeDefined();
  });

  it("never silently falls back to the direct API when Vertex is misconfigured", () => {
    setEnv({
      TALENT_AI_PROVIDER: "vertex",
      TALENT_AI_VERTEX_PROJECT: undefined,
      TALENT_AI_VERTEX_REGION: "us-east5",
      // A direct key being present must NOT rescue a broken Vertex config —
      // that would bill the wrong vendor while looking healthy.
      ANTHROPIC_API_KEY: "sk-ant-test",
    });
    expect(isTalentAiConfigured()).toBe(false);
    expect(missingConfig()).toContain("TALENT_AI_VERTEX_PROJECT");
    expect(() => resolveTalentAi()).toThrow(/TALENT_AI_VERTEX_PROJECT/);
  });

  it("names the region when only that is missing", () => {
    setEnv({
      TALENT_AI_PROVIDER: "vertex",
      TALENT_AI_VERTEX_PROJECT: "proj",
      TALENT_AI_VERTEX_REGION: undefined,
    });
    expect(missingConfig()).toContain("TALENT_AI_VERTEX_REGION");
  });

  it("names the direct key when the direct provider is unconfigured", () => {
    setEnv({ TALENT_AI_PROVIDER: "direct", ANTHROPIC_API_KEY: undefined });
    expect(isTalentAiConfigured()).toBe(false);
    expect(missingConfig()).toContain("ANTHROPIC_API_KEY");
  });

  it("refuses an unrecognised provider rather than guessing a vendor", () => {
    setEnv({ TALENT_AI_PROVIDER: "openai", ANTHROPIC_API_KEY: "sk-ant-test" });
    expect(() => resolveTalentAi()).toThrow(/TALENT_AI_PROVIDER/);
    // The predicate must absorb the throw — a route guard asking "can this
    // run?" should get `false`, not an unhandled 500.
    expect(isTalentAiConfigured()).toBe(false);
  });

  it("treats the provider name case-insensitively and ignores stray whitespace", () => {
    setEnv({
      TALENT_AI_PROVIDER: "  VERTEX ",
      TALENT_AI_VERTEX_PROJECT: "proj",
      TALENT_AI_VERTEX_REGION: "us-east5",
    });
    expect(resolveTalentAi().model).toBe("claude-sonnet-4-5@20250929");
  });
});
