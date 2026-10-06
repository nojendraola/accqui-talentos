import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PartnerPerformanceReport } from "@/components/rewards/PartnerPerformanceReport";
import { getPartnerPerformanceReport, PARTNER_REPORT_PATH } from "@/lib/rewards/partner-reports";
import "./partner-performance-report.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Performance reports", robots: { index: false, follow: false } };

export default async function PartnerPerformancePage({ searchParams }: {
  searchParams: Promise<{ partner?: string | string[]; days?: string | string[] }>;
}) {
  const query = await searchParams;
  const result = await getPartnerPerformanceReport({ partner: query.partner, days: query.days });
  if (result.state === "unauthenticated") redirect(`/auth/signin?next=${encodeURIComponent(PARTNER_REPORT_PATH)}`);
  return <PartnerPerformanceReport result={result} />;
}
