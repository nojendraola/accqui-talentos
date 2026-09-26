import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTH_EMAIL_MAX_AGE_MS, readAuthEmail, stashAuthEmail, type AuthEmailStore } from "@/lib/auth/email-handoff";

function memoryStore(): AuthEmailStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const T0 = Date.UTC(2026, 8, 26, 12, 0, 0);

describe("auth email hand-over", () => {
  it("hands a typed email to the next auth page, trimmed", () => {
    const store = memoryStore();
    stashAuthEmail("  someone@example.com ", store, T0);
    expect(readAuthEmail(store, T0 + 1_000)).toBe("someone@example.com");
  });

  it("forgets on empty input, and never keeps an absurdly long value", () => {
    const store = memoryStore();
    stashAuthEmail("someone@example.com", store, T0);
    stashAuthEmail("   ", store, T0);
    expect(readAuthEmail(store, T0)).toBe("");
    stashAuthEmail(`${"a".repeat(250)}@example.com`, store, T0);
    expect(readAuthEmail(store, T0)).toBe("");
    expect(store.data.size).toBe(0);
  });

  it("ignores a hand-over that is stale or dated in the future", () => {
    const store = memoryStore();
    stashAuthEmail("someone@example.com", store, T0);
    expect(readAuthEmail(store, T0 + AUTH_EMAIL_MAX_AGE_MS)).toBe("someone@example.com");
    expect(readAuthEmail(store, T0 + AUTH_EMAIL_MAX_AGE_MS + 1)).toBe("");
    expect(readAuthEmail(store, T0 - 5 * 60_000)).toBe("");
  });

  it("treats anything it did not write as nothing", () => {
    const store = memoryStore();
    for (const junk of ["not json", "null", "42", '{"email":7,"at":1}', '{"email":"someone@example.com"}', '{"email":"","at":1}']) {
      store.data.set("accqui:auth-email", junk);
      expect(readAuthEmail(store, T0)).toBe("");
    }
  });

  it("never throws when storage is missing, full or blocked", () => {
    const blocked: AuthEmailStore = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("quota"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    expect(() => stashAuthEmail("someone@example.com", blocked, T0)).not.toThrow();
    expect(readAuthEmail(blocked, T0)).toBe("");
    expect(() => stashAuthEmail("someone@example.com", null, T0)).not.toThrow();
    expect(readAuthEmail(null, T0)).toBe("");
  });
});

describe("no email addresses in URLs", () => {
  // A URL is requested, prefetched and logged; an email in one ends up in the
  // server's request logs. Hand it over with lib/auth/email-handoff instead.
  it("no source file builds a link or redirect with an email query parameter", () => {
    const root = join(process.cwd(), "src");
    const offenders = (readdirSync(root, { recursive: true }) as string[])
      .filter((file) => /\.(ts|tsx)$/.test(file))
      .filter((file) => /[?&]email=/.test(readFileSync(join(root, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
