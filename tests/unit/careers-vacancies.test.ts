import { describe, expect, it } from "vitest";

import { ROLE_CATEGORIES } from "@/lib/constants/roles";
import {
  CAREER_TEAMS,
  CAREER_VACANCIES,
  findCareerVacancy,
  isCareerVacancyId,
} from "@/lib/careers/vacancies";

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

  it("provides complete navigation and display data for every vacancy", () => {
    for (const vacancy of CAREER_VACANCIES) {
      expect(vacancy.title).toBeTruthy();
      expect(vacancy.team).toBeTruthy();
      expect(vacancy.summary).toBeTruthy();
      expect(vacancy.outcomes.length).toBeGreaterThanOrEqual(3);
      expect(vacancy.qualities.length).toBeGreaterThanOrEqual(3);
      expect(findCareerVacancy(vacancy.id)).toBe(vacancy);
      expect(isCareerVacancyId(vacancy.id)).toBe(true);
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
});
