import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import type { ClubStatus } from "@/lib/rewards/renter-club-contract";

/** Only mount with a successful club status and live Rewards profile/balance. */
export function RenterClubCard({ displayName, availablePoints, status }: { displayName: string; availablePoints: number; status: ClubStatus }) {
  return <section className="renter-club renter-club__membership" aria-labelledby="club-card-title">
    <div className="renter-club__card">
      <svg className="renter-club__roofline" viewBox="0 0 500 230" fill="none" aria-hidden="true"><path d="M-30 215 190 20l120 105 85-75 130 115" /><path d="M-30 245 190 50l120 105 85-75 130 115" /></svg>
      <div className="renter-club__card-top"><Logo variant="wordmark" tone="paper" size="md" asLink={false} ariaLabel="Accqui" /><span>Renter club</span></div>
      <div className="renter-club__card-name"><span>Your membership</span><h2 id="club-card-title">{displayName}</h2></div>
      <div className="renter-club__card-bottom"><div><span>Available points</span><strong>{availablePoints.toLocaleString("en-GB")}</strong></div><span>{status.rentVerified ? "Rent verified" : "Rent verification required"}</span></div>
    </div>
    <details className="renter-club__card-details"><summary>Membership details</summary><dl><dt>Membership reference</dt><dd>{status.membershipReference}</dd></dl><p>This stable membership identifier is not a barcode, authentication credential or proof of payment. Offer eligibility is checked separately when you redeem.</p></details>
    <div className="renter-club__actions"><Link href="/app/local-offers">Your local offer history →</Link>{!status.rentVerified ? <Link href="/app/rent">Verify rent →</Link> : null}</div>
  </section>;
}
