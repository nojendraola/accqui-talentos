import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { empty, mockDb, operation, outage } from "./mock-db";

const state = vi.hoisted(() => ({ db: null as unknown as SupabaseClient<Database> }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => state.db }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: () => state.db }));
vi.mock("@/lib/admin/guards", () => ({
  authorizeAdmin: async () => ({ ok: true, ctx: { userId: "actor", role: "super_admin" } }),
  requireAdmin: async () => ({ userId: "actor", role: "super_admin" }),
}));
vi.mock("@/components/admin/ApplicantsTable", () => ({ ApplicantsTable: ({ rows }: { rows: { id: string; href: string }[] }) => createElement("div", {}, rows.map((row) => createElement("a", { key: row.id, href: row.href }, row.id))) }));
vi.mock("@/components/admin/InterviewControls", () => ({ ApproveButton: () => createElement("button", {}, "Approve") }));
vi.mock("@/components/admin/StatusControl", () => ({ StatusControl: () => null }));
vi.mock("@/components/admin/DownloadApplicationPdfButton", () => ({ DownloadApplicationPdfButton: () => null }));
vi.mock("@/components/admin/DownloadAiReviewPdfButton", () => ({ DownloadAiReviewPdfButton: () => null }));
vi.mock("@/components/admin/InterviewScheduleCard", () => ({ InterviewScheduleCard: () => null }));
vi.mock("@/components/admin/NotesEditor", () => ({ NotesEditor: () => null }));
vi.mock("@/components/admin/RunAiReviewButton", () => ({ RunAiReviewButton: () => null }));
vi.mock("@/components/admin/StatusTimeline", () => ({ StatusTimeline: () => null }));
vi.mock("@/components/admin/interview/InterviewWorkspace", () => ({ InterviewWorkspace: ({ isSuperAdmin }: { isSuperAdmin: boolean }) => createElement("span", {}, `super-admin:${isSuperAdmin}`) }));
vi.mock("@/components/admin/StoryOpsControls", () => ({ StoryOpsControls: () => null }));
vi.mock("@/components/admin/LiveRefresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/components/admin/InProgressFollowUp", () => ({ InProgressFollowUp: ({ initialQuery, initialCountry }: { initialQuery: string; initialCountry: string }) => createElement("div", {}, `draft-filters:${initialQuery}/${initialCountry}`) }));
vi.mock("@/lib/messaging", () => ({ messagingRepository: () => ({ listSendRecords: async () => [] }) }));
vi.mock("@/app/admin/stories/actions", () => ({ markStoryRead: vi.fn() }));
vi.mock("@/lib/email/templates", () => ({ EMAIL_TEMPLATES: { test: {} }, getTemplate: () => ({ name: "Test" }) }));
vi.mock("@/components/marketing/PublicNav", () => ({ PublicNav: () => null }));
vi.mock("@/components/ui/play/PlayConfetti", () => ({ PlayConfetti: () => null }));

import DashboardPage from "@/app/admin/page";
import ApplicationsPage from "@/app/admin/applications/page";
import InProgressPage from "@/app/admin/applications/in-progress/page";
import CandidatePage from "@/app/admin/applications/[id]/page";
import InterviewsPage from "@/app/admin/interviews/page";
import IntelligencePage from "@/app/admin/interviews/intelligence/page";
import HistoryPage from "@/app/admin/email-templates/[key]/history/page";
import ReviewPage from "@/app/admin/reviews/[id]/page";
import StoriesPage from "@/app/admin/stories/page";
import SubmittedPage from "@/app/join/apply/submitted/page";

const applicant = { id: "a", full_name: "Applicant A", email: "a@example.test", submitted_at: "2026-10-07T12:00:00Z", draft: false, status: "new", role_interests: [] };

beforeEach(() => { state.db = mockDb().db; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("Careers rendered read states", () => {
  it("keeps successful dashboard panels and distinguishes failed counts and recent reads from zero", async () => {
    state.db = mockDb((query) => operation(query, "select")?.[1]
      ? operation(query, "eq", "status")?.[1] === "new" ? outage : { data: null, count: 4, error: null }
      : outage).db;
    const html = renderToStaticMarkup(await DashboardPage());
    expect(html).toContain("Unavailable");
    expect(html).toContain("Couldn&#x27;t load recent applications");
    expect(html).toContain(">4<");
    expect(html).not.toContain("No applications submitted yet");
  });

  it("blocks ready-to-invite when the existing-interview read fails and preserves the successful schedule on shortlist failure", async () => {
    state.db = mockDb((query) => query.table === "interviews" ? outage : { data: [applicant], count: 1, error: null }).db;
    let html = renderToStaticMarkup(await InterviewsPage());
    expect(html).toContain("candidates ready to invite");
    expect(html).toContain("the interview schedule");
    expect(html).not.toContain("No interviews yet");
    expect(html).not.toContain("<button");
    state.db = mockDb((query) => query.table === "applicants" ? outage : empty).db;
    html = renderToStaticMarkup(await InterviewsPage());
    expect(html).toContain("candidates ready to invite");
    expect(html).toContain("No interviews yet");
  });

  it("shows unavailable analytics per dependency while preserving independent scorecard panels", async () => {
    state.db = mockDb((query) => query.table === "interviews" ? outage : empty).db;
    const html = renderToStaticMarkup(await IntelligencePage());
    expect(html).toContain("the interview overview");
    expect(html).toContain("score comparisons");
    expect(html).toContain("the talent pool");
    expect(html).toContain("No scorecards have been submitted yet");
    expect(html).not.toContain("No interviews on record yet");
    expect(html).not.toContain("No rejected candidates");
  });

  it("uses empty template history copy only for a successful empty read", async () => {
    state.db = mockDb(() => outage).db;
    let html = renderToStaticMarkup(await HistoryPage({ params: Promise.resolve({ key: "test" }) }));
    expect(html).toContain("template change history");
    expect(html).not.toContain("No changes recorded yet");
    state.db = mockDb().db;
    html = renderToStaticMarkup(await HistoryPage({ params: Promise.resolve({ key: "test" }) }));
    expect(html).toContain("No changes recorded yet");
  });

  it("distinguishes a failed applicant/review lookup from a successful missing record", async () => {
    for (const Page of [CandidatePage, ReviewPage]) {
      state.db = mockDb(() => outage).db;
      const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "missing" }), searchParams: Promise.resolve({ q: "Name & Co" }) }));
      expect(html).toContain("unavailable");
      expect(html).toContain("q=Name+%26+Co");
      state.db = mockDb(() => ({ data: null, count: 0, error: null })).db;
      await expect(Page({ params: Promise.resolve({ id: "missing" }), searchParams: Promise.resolve({}) })).rejects.toThrow("404");
    }
  });

  it("returns draft detail to its board and restores country and search", async () => {
    state.db = mockDb((query) => query.table === "applicants"
      ? { data: { ...applicant, draft: true }, count: 1, error: null }
      : operation(query, "maybeSingle") ? { data: null, count: 0, error: null } : empty).db;
    const html = renderToStaticMarkup(await CandidatePage({ params: Promise.resolve({ id: "a" }), searchParams: Promise.resolve({ origin: "in-progress", q: "Name & Co", country: "United Kingdom" }) }));
    expect(html).toContain('href="/admin/applications/in-progress?q=Name+%26+Co&amp;country=United+Kingdom"');
    expect(html).toContain("← In progress");
    expect(html).not.toContain("Adjacent applicants");
  });

  it("uses score order for detail neighbours and the verified admin role without a second Supabase session", async () => {
    const rows = [applicant, { ...applicant, id: "b" }, { ...applicant, id: "c" }];
    const mock = mockDb((query) => {
      if (query.table === "applicants") return { data: operation(query, "maybeSingle") ? applicant : rows, count: 3, error: null };
      if (query.table === "interviews") return { data: { id: "interview", offered_slots: [] }, count: 1, error: null };
      if (query.table === "candidate_scores" && !operation(query, "maybeSingle")) return { data: [{ applicant_id: "a", total_score: 20 }, { applicant_id: "b", total_score: 90 }, { applicant_id: "c", total_score: 10 }], count: 3, error: null };
      return operation(query, "maybeSingle") ? { data: null, count: 0, error: null } : empty;
    });
    state.db = mock.db;
    const html = renderToStaticMarkup(await CandidatePage({ params: Promise.resolve({ id: "a" }), searchParams: Promise.resolve({ q: "match", sort: "score", page: "2" }) }));
    expect(html).toContain('href="/admin/applications/b?q=match&amp;sort=score&amp;page=2"');
    expect(html).toContain('href="/admin/applications/c?q=match&amp;sort=score&amp;page=2"');
    expect(html).toContain("super-admin:true");
    expect(mock.getUser).not.toHaveBeenCalled();
  });

  it("carries submitted name search into both date-ordered neighbour queries", async () => {
    const mock = mockDb((query) => query.table === "applicants"
      ? { data: operation(query, "select")?.[0] === "*" ? applicant : { id: "b" }, count: 1, error: null }
      : operation(query, "maybeSingle") ? { data: null, count: 0, error: null } : empty);
    state.db = mock.db;
    await CandidatePage({ params: Promise.resolve({ id: "a" }), searchParams: Promise.resolve({ q: "match", status: "new" }) });
    const neighbours = mock.queries.filter((query) => operation(query, "limit") && query.table === "applicants");
    expect(neighbours).toHaveLength(2);
    for (const query of neighbours) {
      expect(operation(query, "or")?.[0]).toContain("and(or(full_name.ilike.");
      expect(operation(query, "or")?.[0]).toContain("submitted_at.");
      expect(operation(query, "eq", "status")).toEqual(["status", "new"]);
    }
  });

  it("restores the draft-board filters and refuses to show drafts after a failed submitted-email lookup", async () => {
    state.db = mockDb((query) => query.table === "applicants" && operation(query, "eq", "draft")?.[1] === true
      ? { data: [{ ...applicant, draft: true }], count: 1, error: null } : empty).db;
    let html = renderToStaticMarkup(await InProgressPage({ searchParams: Promise.resolve({ q: "Name & Co", country: "United Kingdom" }) }));
    expect(html).toContain("draft-filters:Name &amp; Co/United Kingdom");
    state.db = mockDb((query) => query.table === "applicants" && operation(query, "eq", "draft")?.[1] === false ? outage : empty).db;
    html = renderToStaticMarkup(await InProgressPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Couldn&#x27;t load in-progress applications");
    expect(html).not.toContain("No in-progress applications yet");
  });

  it("paginated score UI discloses sampling and does not advertise a phantom page 41", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ({ ...applicant, id: `id-${i}` }));
    state.db = mockDb((query) => query.table === "applicants" ? { data: rows, count: 2001, error: null } : empty).db;
    const html = renderToStaticMarkup(await ApplicationsPage({ searchParams: Promise.resolve({ sort: "score", page: "40" }) }));
    expect(html).toContain("2001 matches in total");
    expect(html).toContain("outside this sample are not ranked");
    expect(html).toContain("Page 40 of 40");
    expect(html).not.toContain("page=41");
    expect(html).not.toContain("past the end");
  });

  it("provides stories continuation and full counts independently of returned page size", async () => {
    const stories = Array.from({ length: 51 }, (_, i) => ({ id: `story-${i}`, created_at: "2026-10-07T12:00:00Z", story: "A renter story", read_at: "2026-10-07T12:00:00Z" }));
    state.db = mockDb((query) => {
      const range = operation(query, "range") as [number, number] | undefined;
      return { data: range ? stories.slice(range[0], range[1] + 1) : null, count: 51, error: null };
    }).db;
    const html = renderToStaticMarkup(await StoriesPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("51 active stories");
    expect(html).toContain('href="/admin/stories?page=2"');
    expect(html).toContain('href="/admin/stories?archivePage=2"');
    expect(html).toContain('href="/admin/stories?spamPage=2"');
    expect(html).toContain("Page 1 of 2");
  });

  it("preserves archived stories when the active story source is unavailable", async () => {
    const story = { id: "archived-story", created_at: "2026-10-07T12:00:00Z", story: "Archived testimony", archived_at: "2026-10-07T13:00:00Z" };
    state.db = mockDb((query) => operation(query, "not", "archived_at")
      ? { data: [story], count: 1, error: null }
      : operation(query, "range") && operation(query, "is", "archived_at") ? outage : empty).db;
    const html = renderToStaticMarkup(await StoriesPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("the active stories queue");
    expect(html).toContain("Archived testimony");
    expect(html).not.toContain("No stories yet");
  });

  it("keeps the public submitted copy conditional on credentials having been issued", () => {
    const html = renderToStaticMarkup(createElement(SubmittedPage));
    expect(html).toContain("existing account");
    expect(html).toContain("If new portal credentials were issued");
    expect(html).not.toContain("emailed your portal login");
    expect(html).not.toContain("confirmation is already on its way");
  });
});
