import { describe, expect, it } from "vitest";

import { LEGACY_ROLE_LABELS, ROLE_CATEGORIES, ROLE_LABELS } from "@/lib/constants/roles";
import {
  CAREER_TEAMS,
  CAREER_VACANCIES,
  TOTAL_OPENINGS,
  findCareerVacancy,
  isCareerVacancyId,
} from "@/lib/careers/vacancies";

// Words that must never appear on the public careers surface. Pay, hours and
// benefits are discussed with a candidate directly, and nothing on the page
// may imply an employment contract either way.
const FORBIDDEN_COPY = /\b(salary|salaries|stipend|paid|unpaid|pay|wage|compensation|pension|equity|holiday|full-time|part-time)\b/i;

function everyString(vacancy: (typeof CAREER_VACANCIES)[number]): string[] {
  return [
    vacancy.title,
    vacancy.summary,
    vacancy.level,
    vacancy.reportsTo,
    vacancy.conversation,
    ...vacancy.about,
    ...vacancy.responsibilities,
    ...vacancy.requirements,
    ...vacancy.niceToHave,
    ...vacancy.youWillGet,
  ];
}

describe("careers vacancy catalogue", () => {
  it("publishes every configured role except the free-text fallback", () => {
    const configured = ROLE_CATEGORIES.flatMap((category) => category.roles)
      .filter((role) => role.id !== "other")
      .map((role) => role.id)
      .sort();
    const published = CAREER_VACANCIES.map((vacancy) => vacancy.id).sort();

    expect(published).toEqual(configured);
    expect(new Set(published).size).toBe(published.length);
  });

  it("carries a complete job description for every vacancy", () => {
    for (const vacancy of CAREER_VACANCIES) {
      expect(vacancy.title).toBeTruthy();
      expect(vacancy.team).toBeTruthy();
      expect(vacancy.summary).toBeTruthy();
      expect(vacancy.level).toBeTruthy();
      expect(vacancy.reportsTo).toBeTruthy();
      expect(vacancy.workPattern).toBeTruthy();
      expect(vacancy.closing).toBeTruthy();
      expect(vacancy.conversation).toBeTruthy();
      expect(vacancy.openings).toBeGreaterThanOrEqual(1);
      expect(vacancy.about.length).toBeGreaterThanOrEqual(1);
      expect(vacancy.responsibilities.length).toBeGreaterThanOrEqual(5);
      expect(vacancy.requirements.length).toBeGreaterThanOrEqual(4);
      expect(vacancy.niceToHave.length).toBeGreaterThanOrEqual(2);
      expect(vacancy.youWillGet.length).toBeGreaterThanOrEqual(2);
      expect(findCareerVacancy(vacancy.id)).toBe(vacancy);
      expect(isCareerVacancyId(vacancy.id)).toBe(true);
    }
  });

  it("does not describe pay, hours or benefits anywhere in the catalogue", () => {
    for (const vacancy of CAREER_VACANCIES) {
      for (const text of everyString(vacancy)) {
        expect(text, `${vacancy.id}: "${text}"`).not.toMatch(FORBIDDEN_COPY);
      }
    }
  });

  it("gives every job description distinct content", () => {
    const seen = new Map<string, string>();
    for (const vacancy of CAREER_VACANCIES) {
      for (const text of [...vacancy.about, ...vacancy.responsibilities]) {
        const owner = seen.get(text);
        expect(owner, `"${text}" is shared by ${owner} and ${vacancy.id}`).toBeUndefined();
        seen.set(text, vacancy.id);
      }
    }
  });

  it("keeps team filters aligned with the vacancy catalogue", () => {
    const teamIds = new Set(CAREER_TEAMS.map((team) => team.id));

    expect(teamIds.size).toBe(CAREER_TEAMS.length);
    for (const vacancy of CAREER_VACANCIES) {
      expect(teamIds.has(vacancy.teamId)).toBe(true);
    }
    expect(isCareerVacancyId("other")).toBe(false);
    expect(findCareerVacancy("missing-role")).toBeUndefined();
  });

  it("counts places across multi-opening listings", () => {
    expect(TOTAL_OPENINGS).toBeGreaterThanOrEqual(CAREER_VACANCIES.length);
    expect(findCareerVacancy("social-growth-intern")?.openings).toBe(2);
  });
});

describe("role labels", () => {
  it("still resolves every previously published role id", () => {
    for (const [id, label] of Object.entries(LEGACY_ROLE_LABELS)) {
      expect(ROLE_LABELS[id]).toBe(label);
    }
  });

  it("does not offer legacy roles for selection", () => {
    const selectable = new Set(
      ROLE_CATEGORIES.flatMap((category) => category.roles.map((role) => role.id)),
    );
    for (const id of Object.keys(LEGACY_ROLE_LABELS)) {
      expect(selectable.has(id), id).toBe(false);
    }
  });
});
