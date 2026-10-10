import { CircleCheck, Clock3, FileCheck2, FileX2 } from "lucide-react";
import Link from "next/link";
import { RentEvidenceForm } from "@/components/rewards/RentEvidenceForm";
import { isPendingRentEvidenceAward, RENT_UPLOADS_PAUSED_COPY, rentEvidenceCopy } from "@/lib/rewards/rent-evidence-copy";
import { getRentEvidenceHistory, isRentEvidenceEnabled, isRentEvidenceUploadsPaused, type RentEvidenceResult } from "@/lib/rewards/rent-evidence";
import { evidenceCasesEnabled } from "@/lib/rewards/evidence-cases-transport";

function monthLabel(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

function StatusIcon({ status }: { status: RentEvidenceResult["status"] }) {
  if (status === "verified") return <CircleCheck size={19} aria-hidden />;
  if (status === "processing") return <Clock3 size={19} aria-hidden />;
  if (status === "duplicate" || status === "not_eligible") return <FileX2 size={19} aria-hidden />;
  return <FileCheck2 size={19} aria-hidden />;
}

export async function RentEvidencePanel() {
  if (!isRentEvidenceEnabled()) {
    return (
      <section className="rewards-rent-summary">
        <div>
          <span>Opening soon</span>
          <h2>Rent checks are not open yet</h2>
          <p>Nothing has been uploaded. When rent rewards open, you’ll be able to add a screenshot or statement here. Accepted evidence earns 1 point for each whole £1 of verified rent, up to 1,500 points per rent month, ready to spend immediately.</p>
        </div>
      </section>
    );
  }
  // A pause replaces only the upload form. History is still read and shown, so
  // members can see what they already uploaded.
  const uploadsPaused = isRentEvidenceUploadsPaused();
  let history: RentEvidenceResult[] = [];
  let historyUnavailable = false;
  try { history = await getRentEvidenceHistory(); } catch { historyUnavailable = true; }
  const rewardedMonths = new Set(history.filter((item) => item.status === "verified" && item.pointsAwarded > 0 && !isPendingRentEvidenceAward(item)).map((item) => item.tenancyMonth));
  return (
    <>
      {uploadsPaused ? (
        <section className="rewards-rent-summary" aria-labelledby="rent-uploads-paused-title">
          <div>
            <h2 id="rent-uploads-paused-title">{RENT_UPLOADS_PAUSED_COPY.heading}</h2>
            <p>{RENT_UPLOADS_PAUSED_COPY.body}</p>
          </div>
        </section>
      ) : <RentEvidenceForm />}
      <section className="rewards-evidence-history" aria-labelledby="rent-history-title">
        <h2 id="rent-history-title">Your submissions</h2>
        {rewardedMonths.size > 0 ? <p>Rent points are awarded once per rent month. Months already rewarded: {[...rewardedMonths].sort().reverse().map(monthLabel).join(", ")}.</p> : null}
        {historyUnavailable ? (
          <p role="alert">We can’t show your past submissions right now. Your results are safe—refresh in a moment.</p>
        ) : history.length === 0 ? (
          <p>No submissions yet. Your checked months will appear here.</p>
        ) : (
          <div className="rewards-list">
            {history.map((item) => {
              const copy = rentEvidenceCopy(item);
              const pendingAward = isPendingRentEvidenceAward(item) && item.pointsAwarded > 0;
              return (
                <div className="rewards-list-row" key={item.id}>
                  <span className={item.status === "verified" ? "is-positive" : "is-pending"}><StatusIcon status={item.status} /></span>
                  <div>
                    <strong>{monthLabel(item.tenancyMonth)}</strong>
                    <span>{copy.label} · submitted {new Date(item.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
                    <small>{copy.detail}</small>
                    {evidenceCasesEnabled("privacy") || (evidenceCasesEnabled("challenge") && ["verified", "not_eligible", "more_information_required"].includes(item.status))
                      ? <Link href={`/app/rent/cases?evidenceId=${encodeURIComponent(item.id)}`}>Request an explanation or manage evidence privacy →</Link> : null}
                  </div>
                  <b>{pendingAward ? `${item.pointsAwarded.toLocaleString("en-GB")} pts pending` : item.status === "verified" && item.pointsAwarded > 0 ? `+${item.pointsAwarded.toLocaleString("en-GB")} pts` : item.status === "processing" ? "Pending" : "No points added"}</b>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
