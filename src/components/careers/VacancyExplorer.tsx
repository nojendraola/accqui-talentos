"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type {
  CareerTeam,
  CareerVacancy,
  VacancyEngagement,
} from "@/lib/careers/vacancies";

type EngagementFilter = "all" | VacancyEngagement;

const ENGAGEMENT_FILTERS: readonly { id: EngagementFilter; label: string }[] = [
  { id: "all", label: "All types" },
  { id: "Core team", label: "Core team" },
  { id: "Internship", label: "Internships" },
];

export function VacancyExplorer({
  teams,
  vacancies,
}: {
  teams: readonly CareerTeam[];
  vacancies: readonly CareerVacancy[];
}) {
  const [teamId, setTeamId] = useState("all");
  const [engagement, setEngagement] = useState<EngagementFilter>("all");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("en-GB");
    return vacancies.filter((vacancy) => {
      const inTeam = teamId === "all" || vacancy.teamId === teamId;
      const inType = engagement === "all" || vacancy.engagement === engagement;
      const matchesQuery =
        normalizedQuery.length === 0 ||
        `${vacancy.title} ${vacancy.team} ${vacancy.summary}`
          .toLocaleLowerCase("en-GB")
          .includes(normalizedQuery);
      return inTeam && inType && matchesQuery;
    });
  }, [engagement, query, teamId, vacancies]);

  function reset() {
    setQuery("");
    setTeamId("all");
    setEngagement("all");
  }

  return (
    <div className="vacancy-explorer">
      <div className="vacancy-explorer__toolbar">
        <label className="vacancy-search">
          <span className="sr-only">Search roles</span>
          <span className="vacancy-search__icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by role or team"
          />
        </label>
        <p className="vacancy-explorer__count" aria-live="polite">
          {filtered.length} {filtered.length === 1 ? "role" : "roles"}
        </p>
      </div>

      <div className="vacancy-filters" role="group" aria-label="Filter by team">
        <button
          type="button"
          className="vacancy-filter"
          aria-pressed={teamId === "all"}
          onClick={() => setTeamId("all")}
        >
          All teams
        </button>
        {teams.map((team) => (
          <button
            key={team.id}
            type="button"
            className="vacancy-filter"
            aria-pressed={teamId === team.id}
            onClick={() => setTeamId(team.id)}
          >
            {team.name}
          </button>
        ))}
      </div>

      <div
        className="vacancy-filters vacancy-filters--secondary"
        role="group"
        aria-label="Filter by role type"
      >
        {ENGAGEMENT_FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            className="vacancy-filter"
            aria-pressed={engagement === option.id}
            onClick={() => setEngagement(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {filtered.length > 0 ? (
        <div className="vacancy-list">
          {filtered.map((vacancy) => (
            <article key={vacancy.id} className="vacancy-row">
              <div className="vacancy-row__main">
                <div className="vacancy-row__meta">
                  <span>{vacancy.team}</span>
                  <span aria-hidden="true">·</span>
                  <span>{vacancy.engagement}</span>
                  <span aria-hidden="true">·</span>
                  <span>{vacancy.workPattern}, {vacancy.location}</span>
                  {vacancy.openings > 1 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{vacancy.openings} places</span>
                    </>
                  )}
                </div>
                <h3>
                  <Link href={`/careers/${vacancy.id}`}>{vacancy.title}</Link>
                </h3>
                <p>{vacancy.summary}</p>
              </div>
              <Link
                href={`/careers/${vacancy.id}`}
                className="vacancy-row__link"
                aria-label={`View ${vacancy.title} role`}
                tabIndex={-1}
              >
                View role <span aria-hidden="true">↗</span>
              </Link>
            </article>
          ))}
        </div>
      ) : (
        <div className="vacancy-empty">
          <p>No roles match that search.</p>
          <button type="button" onClick={reset}>
            Clear filters
          </button>
        </div>
      )}
    </div>
  );
}
