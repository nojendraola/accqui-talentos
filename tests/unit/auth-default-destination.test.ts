// Sign-in's default destination: /portal in production, /app/discover only in
// a build that explicitly asks for it, and never a way out of the site.
//
// Hosted Events staging deliberately has no Supabase service-role key; /portal
// needs one, so every sign-in without a `next` landed on a 500 there
// (21 September 2026). The fix is a build-time default, NOT the key.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCTION_DEFAULT_NEXT, resolveDefaultNext } from "@/lib/auth/default-destination";

const ORIGIN = "https://accqui-web-events-stg.example";
const ORIGINAL = process.env.NEXT_PUBLIC_AUTH_DEFAULT_NEXT;

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.NEXT_PUBLIC_AUTH_DEFAULT_NEXT;
  else process.env.NEXT_PUBLIC_AUTH_DEFAULT_NEXT = ORIGINAL;
  vi.resetModules();
});

/** safeNext as a build with this setting would compile it. */
async function safeNextBuiltWith(setting: string | undefined) {
  if (setting === undefined) delete process.env.NEXT_PUBLIC_AUTH_DEFAULT_NEXT;
  else process.env.NEXT_PUBLIC_AUTH_DEFAULT_NEXT = setting;
  vi.resetModules();
  return (await import("@/lib/auth/safe-next")).safeNext;
}

describe("the default destination is an exact allow-list", () => {
  it("unset means production's /portal", () => {
    expect(resolveDefaultNext(undefined)).toBe("/portal");
    expect(PRODUCTION_DEFAULT_NEXT).toBe("/portal");
  });

  it("only /app/discover may replace it", () => {
    expect(resolveDefaultNext("/app/discover")).toBe("/app/discover");
  });

  it("anything else, including a redirect attempt, keeps /portal", () => {
    for (const value of ["", "/app/discover/", "/APP/DISCOVER", " /app/discover", "/app", "/admin",
      "https://evil.example/", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
      expect(resolveDefaultNext(value), JSON.stringify(value)).toBe("/portal");
    }
  });
});

describe("safeNext, as each build compiles it", () => {
  it("PRODUCTION build (setting absent): no next still means /portal", async () => {
    const safeNext = await safeNextBuiltWith(undefined);
    expect(safeNext(undefined, ORIGIN)).toBe("/portal");
    expect(safeNext("", ORIGIN)).toBe("/portal");
  });

  it("STAGING build: no next means /app/discover", async () => {
    const safeNext = await safeNextBuiltWith("/app/discover");
    expect(safeNext(undefined, ORIGIN)).toBe("/app/discover");
    expect(safeNext(null, ORIGIN)).toBe("/app/discover");
  });

  it("STAGING build: a safe return URL is still honoured exactly", async () => {
    const safeNext = await safeNextBuiltWith("/app/discover");
    expect(safeNext("/staff/events", ORIGIN)).toBe("/staff/events");
    expect(safeNext("/app/events/tickets", ORIGIN)).toBe("/app/events/tickets");
    expect(safeNext("/app/events/c2620886-5dda-4329-af8f-a1e99b6499f6?x=1", ORIGIN))
      .toBe("/app/events/c2620886-5dda-4329-af8f-a1e99b6499f6?x=1");
  });

  it("STAGING build: open-redirect attempts fall back to the default, never off-site", async () => {
    const safeNext = await safeNextBuiltWith("/app/discover");
    for (const hostile of ["//evil.example", "/\\evil.example", "https://evil.example/app",
      "/portal/../..//evil.example", `${ORIGIN}//evil.example`, "javascript:alert(1)"]) {
      expect(safeNext(hostile, ORIGIN), hostile).toBe("/app/discover");
    }
  });

  it("a build with a NON-permitted setting behaves exactly like production", async () => {
    const safeNext = await safeNextBuiltWith("https://evil.example/");
    expect(safeNext(undefined, ORIGIN)).toBe("/portal");
    expect(safeNext("//evil.example", ORIGIN)).toBe("/portal");
  });
});

describe("no auth fallback bypasses the default", () => {
  // e9c17f6 routed five fallbacks through DEFAULT_NEXT and missed a sixth
  // (SignUpForm). This fails if any auth code hard-codes "/portal" as a fallback.
  const roots = ["src/app/auth", "src/components/auth", "src/lib/auth"];
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });

  it("uses DEFAULT_NEXT, never a literal \"/portal\", as the fallback destination", () => {
    const offenders = roots.flatMap((root) => files(join(process.cwd(), root)))
      .filter((file) => !file.endsWith("default-destination.ts"))
      .flatMap((file) => readFileSync(file, "utf8").split("\n")
        .map((line, i) => ({ file: file.replace(process.cwd() + "/", ""), line: i + 1, text: line.trim() }))
        .filter(({ text }) => /(\?\?|\|\||redirectTo:)\s*["']\/portal["']/.test(text)));
    expect(offenders).toEqual([]);
  });
});

describe("the surface home is the fallback (#90/#92 reconciled with the staging override)", () => {
  // Main made the signed-in home depend on the product surface (/app for
  // rewards, /portal otherwise). The staging override must still win where it
  // is set, and must stay an exact allow-list either way.
  it("falls back to the surface's own home when nothing is configured", () => {
    expect(resolveDefaultNext(undefined, "/app")).toBe("/app");
    expect(resolveDefaultNext(undefined, "/portal")).toBe("/portal");
  });

  it("keeps the permitted staging override ahead of the surface home", () => {
    expect(resolveDefaultNext("/app/discover", "/app")).toBe("/app/discover");
  });

  it("ignores anything outside the allow-list, whatever the surface", () => {
    for (const bad of ["", "/app/discover/", "https://evil.example", "/evil"]) {
      expect(resolveDefaultNext(bad, "/app")).toBe("/app");
    }
  });
});
