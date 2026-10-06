import { describe, expect, it } from "vitest";
import {
  REWARDS_WORKSPACE_NAV,
  rewardsWorkspaceNavigation,
  workspaceDestination,
} from "@/lib/rewards/admin-workspace-nav";

// Pure navigation only: no session, database, browser or ledger is mocked here.
const routes = [
  "/admin/rewards",
  "/admin/rewards/club",
  "/admin/rewards/loyalty",
  "/admin/rewards/partners",
  "/admin/rewards/offers",
  "/admin/rewards/rent",
  "/admin/rewards/rent-challenges",
  "/admin/rewards/privacy-cases",
  "/admin/rewards/evidence-holds",
  "/admin/rewards/ledger",
  "/admin/rewards/redemptions",
  "/admin/rewards/members",
  "/admin/rewards/events",
  "/admin/rewards/messages",
  "/admin/rewards/campaigns",
  "/admin/rewards/referral-rules",
  "/admin/rewards/audit",
  "/admin/rewards/economics",
] as const;

describe("Rewards Daily workspace navigation", () => {
  it("keeps loyalty out of sidebar, tool search and selected destinations until its server gate is on", () => {
    for (const enabled of [undefined, false]) {
      const navigation = rewardsWorkspaceNavigation(enabled);
      expect(navigation.some(item => item.href === "/admin/rewards/loyalty")).toBe(false);
      expect(workspaceDestination("/admin/rewards/loyalty", navigation)).toBeUndefined();
    }
    expect(workspaceDestination("/admin/rewards/loyalty", rewardsWorkspaceNavigation(true))?.label).toBe("Business loyalty");
  });
  it("exposes each agreed destination exactly once", () => {
    expect(REWARDS_WORKSPACE_NAV.map(({ href }) => href).sort()).toEqual([...routes].sort());
    expect(new Set(REWARDS_WORKSPACE_NAV.map(({ href }) => href)).size).toBe(routes.length);
    for (const entry of REWARDS_WORKSPACE_NAV) {
      expect(entry.label.trim()).not.toBe("");
      expect(["workspace", "operations"]).toContain(entry.group);
    }
    expect(new Set(REWARDS_WORKSPACE_NAV.map(({ group }) => group))).toEqual(
      new Set(["workspace", "operations"]),
    );
  });

  it.each(routes)("resolves only the current destination for %s", (pathname) => {
    const expected = REWARDS_WORKSPACE_NAV.find(({ href }) => href === pathname);
    expect(workspaceDestination(pathname)).toEqual(expected);
    if (pathname !== "/admin/rewards") {
      expect(workspaceDestination(pathname)?.href).not.toBe("/admin/rewards");
    }
  });

  it.each(routes.slice(1))("keeps nested routes in their own section: %s", (pathname) => {
    expect(workspaceDestination(`${pathname}/detail`)?.href).toBe(pathname);
  });

  it.each(routes.slice(1))("does not confuse sibling prefixes: %s", (pathname) => {
    expect(workspaceDestination(`${pathname}-other`)).toBeUndefined();
    expect(workspaceDestination(`${pathname}extra/detail`)).toBeUndefined();
  });

  it.each([
    "", "/", "/admin", "/admin/events", "/admin/reward", "/admin/rewards-other",
    "/admin/rewards/unknown", "/admin/rewards/fraud", "/admin/rewards/content",
    "/app/rewards", "/partners/portal", "/somewhere/admin/rewards/partners",
  ])("does not select Overview or another section for unrelated path %s", (pathname) => {
    expect(workspaceDestination(pathname)).toBeUndefined();
  });

  it("does not retain the active section between calls", () => {
    expect(workspaceDestination("/admin/rewards/partners")?.href).toBe("/admin/rewards/partners");
    expect(workspaceDestination("/admin/rewards/offers")?.href).toBe("/admin/rewards/offers");
    expect(workspaceDestination("/admin/rewards/unknown")).toBeUndefined();
    expect(workspaceDestination("/admin/rewards")?.href).toBe("/admin/rewards");
  });
});
