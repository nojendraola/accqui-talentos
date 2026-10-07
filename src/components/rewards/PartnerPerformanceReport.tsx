"use client";

import { Logo } from "@/components/ui/Logo";
import type { PartnerReportResult } from "@/lib/rewards/partner-reports";

// Fixed same-origin form destinations; no client import of the server reader.
const reportPath = "/partners/portal/reports/performance";
const downloadPath = `${reportPath}/download`;
const spendLabels = { under_10: "Under £10", "10_24": "£10–£24.99", "25_49": "£25–£49.99", "50_99": "£50–£99.99", "100_plus": "£100 or more" } as const;
const when = (value: string) => new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC",
}).format(new Date(value)) + " UTC";
const number = (value: number) => value.toLocaleString("en-GB");
const messages = {
  disabled: ["Reports are paused", "Performance reports are not available for this workspace yet."],
  forbidden: ["Business access could not be confirmed", "Choose a business with active access, or contact your Accqui partner manager."],
  unauthenticated: ["Sign in to view reports", "Your session could not be confirmed. Sign in again to continue."],
  unavailable: ["The report is unavailable", "We could not read the authoritative activity figures. Please try again in a moment."],
  invalid: ["Choose a valid report", "Select a business and a discovery period of 7, 30 or 90 days."],
} as const;

export function PartnerPerformanceReport({ result, recoveryHref = reportPath }: { result: PartnerReportResult; recoveryHref?: string }) {
  if (result.state !== "ready") return <section className="partner-report" aria-labelledby="partner-report-title">
    <span className="portal-kicker">Partner performance</span><h1 id="partner-report-title">Performance reports</h1>
    <div className="pr-panel" role="status"><h2>{messages[result.state][0]}</h2><p>{messages[result.state][1]}</p>
      <a className="pr-button" href={recoveryHref}>Reload reports</a><p>No figures have been estimated.</p>
    </div>
  </section>;
  const { report, businesses, hasMoreBusinesses } = result;
  const { club, analytics } = report;
  const metrics = [
    ["Customer activations", club.activationCount, "Recorded offer activations. A purchase is not verified."],
    ["Business-confirmed benefits", club.honouredCount, "Your business reported that the benefit was honoured."],
    ["Unique members", club.uniqueMembers, "Members with a recorded activation in this period."],
    ["Repeat members", club.repeatMembers, "Members with repeat honoured benefits in the Club summary."],
  ] as const;
  const discovery = [
    ["Profile views", analytics.profileViews], ["Offer views", analytics.offerViews],
    ["Voucher reservations", analytics.reservations], ["Voucher redemptions", analytics.redemptions],
  ] as const;
  return <section className="partner-report" aria-labelledby="partner-report-title">
    <div className="pr-print-brand"><Logo variant="wordmark" size="sm" asLink={false} ariaLabel="Accqui" /></div>
    <header className="pr-heading"><div><span className="portal-kicker">Partner performance · Aggregate activity</span>
      <h1 id="partner-report-title">See what brings members back.</h1><p className="pr-business">{report.businessName}</p>
      <p>Activations, benefits and repeat use, with the source and reporting period kept in view.</p>
    </div><div className="pr-actions pr-screen-only">
      <form action={downloadPath} method="post"><input type="hidden" name="partner" value={report.partnerId} /><input type="hidden" name="days" value={analytics.days} />
        <button className="pr-button" type="submit">Download CSV</button>
      </form><button className="pr-button pr-button--quiet" type="button" onClick={() => window.print()}>Print report</button>
    </div></header>
    <form className="pr-filters pr-screen-only" action={reportPath} method="get">
      <div className="pr-filter-field"><label htmlFor="pr-business">Business</label><select id="pr-business" name="partner" defaultValue={report.partnerId}>
        {businesses.map(business => <option key={business.partnerId} value={business.partnerId}>{business.label}</option>)}
      </select></div>
      <div className="pr-filter-field"><label htmlFor="pr-days">Discovery period</label><select id="pr-days" name="days" defaultValue={analytics.days}><option value="7">7 calendar days</option><option value="30">30 calendar days</option><option value="90">90 calendar days</option></select></div>
      <button className="pr-button pr-button--quiet" type="submit">Update report</button>
      <p>Club activity uses its own rolling source period below.</p>
      {hasMoreBusinesses ? <p>Only the first page of active business assignments is available. Contact your partner manager for an assignment not shown here.</p> : null}
    </form>
    <p className="pr-freshness">Retrieved <time dateTime={report.retrievedAt}>{when(report.retrievedAt)}</time>. Each report and CSV reads the service again. Figures may change after retrieval; this is not a source snapshot timestamp.</p>
    <section className="pr-panel" aria-labelledby="pr-club-title"><div className="pr-section-heading"><span className="pr-number" aria-hidden="true">01</span><div>
      <h2 id="pr-club-title">Local offer participation</h2><p>Source: private Rewards Club summary · rolling period</p>
      <p className="pr-period"><time dateTime={club.periodStart}>{when(club.periodStart)}</time> to <time dateTime={club.periodEnd}>{when(club.periodEnd)}</time></p>
    </div></div><dl className="pr-metrics">{metrics.map(([label, value, hint]) => <div key={label}><dt>{label}</dt><dd>{number(value)}</dd><p>{hint}</p></div>)}</dl>
      {club.activationCount === 0 ? <p>No activations were recorded in this source period.</p> : null}
      <p className="pr-note">A first recorded Accqui activation does not establish a first-time customer. Business confirmation is a report that a benefit was honoured, not verification of payment.</p>
    </section>
    <section className="pr-panel" aria-labelledby="pr-spend-title"><div className="pr-section-heading"><span className="pr-number" aria-hidden="true">02</span><div>
      <h2 id="pr-spend-title">Optional spending reports</h2><p>Source: customer declarations in the same Club period above</p>
    </div></div><p><strong>{number(club.declaredSpendCount)}</strong> optional declarations. These bands are not verified sales, revenue or savings.</p>
      <dl className="pr-bands">{(Object.keys(spendLabels) as (keyof typeof spendLabels)[]).map(band => <div key={band}><dt>{spendLabels[band]}</dt><dd>{number(club.spendBands[band])}</dd></div>)}</dl>
      <p className="pr-note">A missing declaration is not zero spend. No estimated total is calculated from these ranges.</p>
    </section>
    <section className="pr-panel" aria-labelledby="pr-discovery-title"><div className="pr-section-heading"><span className="pr-number" aria-hidden="true">03</span><div>
      <h2 id="pr-discovery-title">Discovery and vouchers</h2><p>Source: private business analytics · {analytics.days} inclusive UTC calendar days</p>
      <p className="pr-period"><time dateTime={analytics.from}>{analytics.from}</time> through <time dateTime={analytics.to}>{analytics.to}</time></p>
    </div></div><dl className="pr-metrics pr-metrics--compact">{discovery.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{number(value)}</dd></div>)}</dl>
      <p className="pr-note">Voucher activity is separate from Club activations and business-confirmed benefits. These sources have different periods and are not added together.</p>
      <div className="pr-table-wrap" tabIndex={0} role="region" aria-label="Daily discovery activity"><table><caption>Daily discovery activity · only source-returned dates</caption>
        <thead><tr><th scope="col">UTC date</th><th scope="col">Profile views</th><th scope="col">Offer views</th><th scope="col">Reservations</th><th scope="col">Redemptions</th></tr></thead>
        <tbody>{analytics.daily.map(row => <tr key={row.day}><th scope="row">{row.day}</th><td>{number(row.profileViews)}</td><td>{number(row.offerViews)}</td><td>{number(row.reservations)}</td><td>{number(row.redemptions)}</td></tr>)}</tbody>
      </table></div>{analytics.daily.length === 0 ? <p>No daily rows were returned by the source for this period.</p> : null}
      <p className="pr-note">Dates absent from the daily output are not filled with zeroes. No member identities or rent evidence are included.</p>
    </section>
    <footer className="pr-footer">Accqui partner performance report · {report.businessName} · Aggregate counts only</footer>
  </section>;
}
