import { describe, expect, it } from "vitest";
import { applicationListContext, applicationContextSearch, applicationsQuery, rankedApplicantSample, inProgressHref, inProgressSearch } from "@/lib/admin/applications-query";
import { reviewContextSearch, reviewsHref } from "@/lib/admin/reviews-query";
import { storyPageQuery, storiesHref } from "@/lib/admin/stories-query";
import { empty, mockDb, operation, outage } from "./mock-db";

describe("Careers query continuity", () => {
  it("combines literal name/email search with keyset predicates without overwriting either", async () => {
    const mock = mockDb();
    await applicationsQuery(mock.db, { q: 'A%,_("\\', status: "shortlisted", sort: "submitted" }, 'submitted_at.lt."2026-10-07",id.gt."abc"');
    const query = mock.queries[0];
    expect(operation(query, "eq", "draft")).toEqual(["draft", false]);
    expect(operation(query, "eq", "status")).toEqual(["status", "shortlisted"]);
    expect(query.operations.filter(([name]) => name === "or")).toHaveLength(1);
    const filter = String(operation(query, "or")?.[0]);
    expect(filter).toContain("and(or(full_name.ilike.");
    expect(filter).toContain("email.ilike.");
    expect(filter).toContain('or(submitted_at.lt."2026-10-07",id.gt."abc")');
    expect(filter).toContain("\\\\%");
    expect(filter).toContain("\\\\_");
    expect(filter).toContain('\\"');
  });

  it("ranks only the returned newest sample with scores bound to exactly those IDs", async () => {
    const rows = [
      { id: "a", submitted_at: "2026-10-07T12:00:00Z" },
      { id: "b", submitted_at: "2026-10-06T12:00:00Z" },
      { id: "c", submitted_at: "2026-10-07T12:00:00Z" },
      { id: "d", submitted_at: null },
    ];
    const mock = mockDb((query) => query.table === "applicants"
      ? { data: rows, count: 2001, error: null }
      : { data: [{ applicant_id: "a", total_score: 20 }, { applicant_id: "b", total_score: 90 }, { applicant_id: "c", total_score: 20 }], count: 3, error: null });
    const result = await rankedApplicantSample(mock.db, { q: "match", sort: "score" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.map((row) => row.id)).toEqual(["b", "a", "c", "d"]);
    expect(result.totalMatches).toBe(2001);
    expect(operation(mock.queries[0], "limit")).toEqual([2000]);
    expect(operation(mock.queries[1], "in")).toEqual(["applicant_id", ["a", "b", "c", "d"]]);
  });

  it("uses small exact-ID batches and fails if a score response was truncated", async () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({ id: `id-${i}`, submitted_at: null }));
    const mock = mockDb((query) => query.table === "applicants" ? { data: rows, count: 201, error: null } : empty);
    expect((await rankedApplicantSample(mock.db, { sort: "score" })).ok).toBe(true);
    expect(mock.queries.slice(1).map((query) => (operation(query, "in")?.[1] as string[]).length)).toEqual([100, 100, 1]);
    const truncated = mockDb((query) => query.table === "applicants" ? { data: rows, count: 201, error: null } : { data: [], count: 1, error: null });
    expect((await rankedApplicantSample(truncated.db, { sort: "score" })).ok).toBe(false);
    const failed = mockDb(() => outage);
    expect((await rankedApplicantSample(failed.db, { sort: "score" })).ok).toBe(false);
  });

  it("round trips encoded application and draft-board context through fixed local routes", () => {
    const ctx = applicationListContext({ q: " A&B ", sort: "score", status: "shortlisted", page: "2" });
    expect(applicationContextSearch(ctx)).toBe("status=shortlisted&q=A%26B&sort=score&page=2");
    const draftContext = new URLSearchParams(inProgressSearch("Name & Co", "United Kingdom"));
    expect(draftContext.get("origin")).toBe("in-progress");
    expect(inProgressHref(draftContext.get("q")!, draftContext.get("country")!)).toBe("/admin/applications/in-progress?q=Name+%26+Co&country=United+Kingdom");
    expect(applicationListContext({ page: "2x", status: "other", sort: "other" })).toEqual({ q: undefined, status: undefined, sort: "submitted", page: 1 });
  });

  it("preserves every review control and excludes arbitrary return destinations", () => {
    const context = { q: "A&B", frustration: "Cold", area: "City", who: "Agent", rating: "3", student: "yes", giveaway: "yes", deposit: "Partly", again: "Maybe", rent: "500–1000", sort: "low", next: "https://attacker.test" };
    const search = reviewContextSearch(context);
    expect([...new URLSearchParams(search).keys()]).toHaveLength(11);
    expect(new URLSearchParams(search).get("q")).toBe("A&B");
    expect(reviewsHref(context)).toBe(`/admin/reviews?${search}`);
    expect(search).not.toContain("attacker");
    expect(reviewContextSearch({ sort: ["high", "low"], q: "" })).toBe("");
  });

  it("paginates separate deterministic active, archive and spam scopes and keeps all page positions", async () => {
    const mock = mockDb();
    const sp = { page: "3", archivePage: "2", spamPage: "4" };
    for (const scope of ["active", "archived", "spam"] as const) await storyPageQuery(mock.db, sp, scope);
    expect(operation(mock.queries[0], "range")).toEqual([100, 149]);
    expect(operation(mock.queries[0], "is")).toEqual(["archived_at", null]);
    expect(operation(mock.queries[1], "not")).toEqual(["archived_at", "is", null]);
    expect(operation(mock.queries[2], "eq")).toEqual(["honeypot_tripped", true]);
    for (const query of mock.queries) {
      expect(query.operations.filter(([name]) => name === "order")).toEqual([["order", ["created_at", { ascending: false }]], ["order", ["id", { ascending: false }]]]);
    }
    expect(storiesHref(sp, "active", 4)).toBe("/admin/stories?page=4&archivePage=2&spamPage=4");
    expect(storiesHref(sp, "spam", 1)).toBe("/admin/stories?page=3&archivePage=2");
  });

  it("fills story pages under a low response ceiling without skipping older rows", async () => {
    const rows = Array.from({ length: 51 }, (_, i) => ({ id: `story-${i}` }));
    const mock = mockDb((query) => {
      const [from, to] = operation(query, "range") as [number, number];
      return { data: rows.slice(from, Math.min(from + 10, to + 1)), count: 51, error: null };
    });
    const first = await storyPageQuery(mock.db, {}, "active");
    const second = await storyPageQuery(mock.db, { page: "2" }, "active");
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect([...(first.data ?? []), ...(second.data ?? [])].map((row) => row.id)).toEqual(rows.map((row) => row.id));
    expect(mock.queries.map((query) => operation(query, "range")?.[0])).toEqual([0, 10, 20, 30, 40, 50]);
  });
});
