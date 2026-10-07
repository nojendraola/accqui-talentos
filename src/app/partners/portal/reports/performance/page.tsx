import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PartnerPerformanceReport } from "@/components/rewards/PartnerPerformanceReport";
import { getPartnerPerformanceReport, PARTNER_REPORT_PATH } from "@/lib/rewards/partner-reports";
import "./partner-performance-report.css";
import { partnerPortalHref, partnerSignInHref } from "../../navigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Performance reports", robots: { index: false, follow: false } };

export default async function PartnerPerformancePage({ searchParams }: {
  searchParams: Promise<{ partner?: string | string[]; days?: string | string[] }>;
}) {
  const query = await searchParams;
  const result = await getPartnerPerformanceReport({ partner: query.partner, days: query.days });
  if (result.state === "unauthenticated") redirect(partnerSignInHref(PARTNER_REPORT_PATH, query.partner, query.days));
  return <PartnerPerformanceReport result={result} recoveryHref={partnerPortalHref(PARTNER_REPORT_PATH, query.partner, query.days)} />;
}
