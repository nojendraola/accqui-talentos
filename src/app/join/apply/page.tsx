// Server-rendered entry point for the application — the one-question-per-
// screen ApplicationFlow. (The legacy 6-step wizard and its ?legacy=1
// escape hatch were retired once the flow was verified in production.)
import type { Metadata } from "next";
import { ApplicationFlow } from "@/components/join/flow/FlowEngine";
import { isCareerVacancyId } from "@/lib/careers/vacancies";
import { buildMetadata } from "@/lib/seo";

export const metadata: Metadata = buildMetadata({
  title: "Apply to join",
  description:
    "Tell us about you, what you've built, and your renting story, one question at a time. No CV-speak.",
  path: "/join/apply",
});

export default async function ApplyPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string | string[] }>;
}) {
  const requestedRole = (await searchParams).role;
  const roleId = Array.isArray(requestedRole) ? requestedRole[0] : requestedRole;

  return (
    <ApplicationFlow
      initialRoleId={
        roleId && isCareerVacancyId(roleId) ? roleId : undefined
      }
    />
  );
}
