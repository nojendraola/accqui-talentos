// Contributors list — Server Component.
// Lists all rows in the contributors table. Admin RLS (is_admin()) allows
// reads for admin / super_admin sessions. Supports a simple ?active= filter
// via URL search params.
import type { Metadata } from "next";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { ContributorControls } from "@/components/admin/ContributorControls";

// Server-rendered on demand. This page reads Supabase, so prerendering it at
// build time requires credentials the build environment does not (and should not)
// have — an admin page baked into static HTML at build time is also the wrong
// shape regardless of env.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Contributors" };

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

// Active-filter pill — keeps it a plain link so no client JS is needed.
function FilterChip({
  label,
  href,
  active,
}: {
  label: string;
  href: string;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={[
        "rounded-full min-h-[2.25rem] flex items-center px-3 py-1.5 text-xs font-medium transition-colors",
        active
          ? "bg-[var(--brand-navy)] text-[var(--brand-cream-admin)]"
          : "border border-[var(--border)] bg-white text-[var(--brand-gray-admin)] hover:border-[var(--brand-navy)]/30 hover:text-[var(--brand-navy)]",
      ].join(" ")}
    >
      {label}
    </Link>
  );
}

// Skill chip — presentational only.
function SkillChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-full bg-[var(--brand-gold)]/12 px-2 py-0.5 text-[11px] font-medium text-[#7A5B12] ring-1 ring-inset ring-[var(--brand-gold)]/30">
      {label}
    </span>
  );
}

// Active-status badge — purely presentational (toggle lives in ContributorControls).
function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span
      className={[
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
        active
          ? "bg-[#E7F6EC] text-[#176437] [--tw-ring-color:#B2E3C2]"
          : "bg-[#F1F2F4] text-[#5C6470] [--tw-ring-color:#D7DBE1]",
      ].join(" ")}
    >
      {active ? "Active" : "Inactive"}
    </span>
  );
}

export default async function ContributorsPage({
  searchParams,
}: {
  searchParams: Promise<{ active?: string }>;
}) {
  // Next 15: searchParams is a Promise — must be awaited.
  const { active: activeParam } = await searchParams;

  // Resolve filter: undefined = all, "true" / "false" = filtered.
  const activeFilter: boolean | undefined =
    activeParam === "true" ? true : activeParam === "false" ? false : undefined;

  const supabase = await supabaseServer();

  let query = supabase
    .from("contributors")
    .select(
      "id, full_name, email, skills, availability, active, projects_count, deadlines_met, joined_at",
    )
    .order("joined_at", { ascending: false, nullsFirst: false });

  if (activeFilter !== undefined) {
    query = query.eq("active", activeFilter);
  }

  const { data: contributors } = await query;
  const rows = contributors ?? [];

  const activeCount = rows.filter((r) => r.active).length;
  const subtitleParts: string[] = [`${rows.length} ${rows.length === 1 ? "contributor" : "contributors"}`];
  if (activeFilter === undefined && rows.length > 0) {
    subtitleParts.push(`${activeCount} active`);
  }

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--brand-navy)]">
          Contributors
        </h1>
        <p className="mt-1 text-sm text-[var(--brand-gray-admin)]">
          {subtitleParts.join(" · ")}
          {activeFilter === true && " · Active only"}
          {activeFilter === false && " · Inactive only"}
        </p>
      </header>

      {/* Active filter chips */}
      <div className="flex flex-wrap gap-2">
        <FilterChip label="All" href="/admin/contributors" active={activeFilter === undefined} />
        <FilterChip
          label="Active"
          href="/admin/contributors?active=true"
          active={activeFilter === true}
        />
        <FilterChip
          label="Inactive"
          href="/admin/contributors?active=false"
          active={activeFilter === false}
        />
      </div>

      {/* List */}
      <section
        aria-label="Contributors list"
        className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-white shadow-[0_1px_2px_rgba(12,35,72,0.04)]"
      >
        {rows.length === 0 ? (
          <div className="px-8 py-14 text-center">
            <p className="text-sm font-medium text-[var(--brand-navy)]">
              No contributors yet. Accepted applicants become contributors.
            </p>
            <p className="mt-1.5 text-xs text-[var(--brand-gray-admin)]">
              Move an application to &ldquo;Accepted&rdquo; to add them here.
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs uppercase tracking-[0.08em] text-[var(--brand-gray-admin)]">
                <th className="px-6 py-3 font-medium">Contributor</th>
                <th className="hidden px-4 py-3 font-medium lg:table-cell">Skills</th>
                <th className="hidden px-4 py-3 font-medium md:table-cell">Availability</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="hidden px-4 py-3 text-right font-medium sm:table-cell">
                  Projects
                </th>
                <th className="hidden px-4 py-3 text-right font-medium md:table-cell">
                  Deadlines met
                </th>
                <th className="hidden px-6 py-3 text-right font-medium lg:table-cell">
                  Joined
                </th>
                <th className="px-4 py-3 font-medium">
                  <span className="sr-only">Toggle active</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row) => {
                const skills = row.skills ?? [];
                // Show up to 3 skill chips inline; overflow is truncated with "+N more".
                const visibleSkills = skills.slice(0, 3);
                const remainingSkills = skills.length - visibleSkills.length;

                return (
                  <tr
                    key={row.id}
                    className="group transition-colors hover:bg-[var(--brand-cream-admin)]/60"
                  >
                    {/* Name + email */}
                    <td className="px-6 py-3.5">
                      <span className="block font-medium text-[var(--brand-ink-admin)] group-hover:text-[var(--brand-navy)]">
                        {row.full_name}
                      </span>
                      <span className="block truncate text-xs text-[var(--brand-gray-admin)]">
                        {row.email}
                      </span>
                    </td>

                    {/* Skills chips */}
                    <td className="hidden px-4 py-3.5 lg:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {visibleSkills.length > 0 ? (
                          <>
                            {visibleSkills.map((skill) => (
                              <SkillChip key={skill} label={skill} />
                            ))}
                            {remainingSkills > 0 && (
                              <span className="text-xs text-[var(--brand-gray-admin)]">
                                +{remainingSkills} more
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-xs text-[var(--brand-gray-admin)]">—</span>
                        )}
                      </div>
                    </td>

                    {/* Availability */}
                    <td className="hidden px-4 py-3.5 text-[var(--brand-gray-admin)] md:table-cell">
                      {row.availability ?? "—"}
                    </td>

                    {/* Active badge */}
                    <td className="px-4 py-3.5">
                      <ActiveBadge active={row.active} />
                    </td>

                    {/* Projects count */}
                    <td className="hidden px-4 py-3.5 text-right tabular-nums text-[var(--brand-navy)] sm:table-cell">
                      {row.projects_count}
                    </td>

                    {/* Deadlines met */}
                    <td className="hidden px-4 py-3.5 text-right tabular-nums md:table-cell">
                      <span
                        className={
                          row.deadlines_met > 0
                            ? "text-[#176437]"
                            : "text-[var(--brand-gray-admin)]"
                        }
                      >
                        {row.deadlines_met}
                      </span>
                    </td>

                    {/* Joined date */}
                    <td className="hidden px-6 py-3.5 text-right text-xs text-[var(--brand-gray-admin)] lg:table-cell">
                      {dateFmt.format(new Date(row.joined_at))}
                    </td>

                    {/* Active toggle */}
                    <td className="px-4 py-3.5 text-right">
                      <ContributorControls id={row.id} active={row.active} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
