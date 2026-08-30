"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { CareerTeam, CareerVacancy } from "@/lib/careers/vacancies";

export function VacancyExplorer({
  teams,
  vacancies,
}: {
  teams: readonly CareerTeam[];
  vacancies: readonly CareerVacancy[];
}) {
  const [teamId, setTeamId] = useState("all");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("en-GB");
    return vacancies.filter((vacancy) => {
      const inTeam = teamId === "all" || vacancy.teamId === teamId;
      const matchesQuery =
        normalizedQuery.length === 0 ||
        `${vacancy.title} ${vacancy.team} ${vacancy.summary}`
          .toLocaleLowerCase("en-GB")
          .includes(normalizedQuery);
      return inTeam && matchesQuery;
    });
  }, [query, teamId, vacancies]);

  return (
    <div className="vacancy-explorer">
      <div className="vacancy-explorer__toolbar">
        <label className="vacancy-search">
          <span className="sr-only">Search vacancies</span>
          <span className="vacancy-search__icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by role, team, or craft"
          />
        </label>
        <p className="vacancy-explorer__count" aria-live="polite">
          {filtered.length} {filtered.length === 1 ? "opening" : "openings"}
        </p>
      </div>

      <div className="vacancy-filters" aria-label="Filter vacancies by team">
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
                  <span>{vacancy.location}</span>
                </div>
                <h3>{vacancy.title}</h3>
                <p>{vacancy.summary}</p>
              </div>
              <Link
                href={`/careers/${vacancy.id}`}
                className="vacancy-row__link"
                aria-label={`View ${vacancy.title} vacancy`}
              >
                View role <span aria-hidden="true">↗</span>
              </Link>
            </article>
          ))}
        </div>
      ) : (
        <div className="vacancy-empty">
          <p>No roles match that search yet.</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setTeamId("all");
            }}
          >
            Clear filters
          </button>
        </div>
      )}
    </div>
  );
}
