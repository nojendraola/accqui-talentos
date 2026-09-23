import Link from "next/link";

export default function PartnerNotFound() {
  return (
    <div className="public-catalogue-content public-catalogue-content--detail">
      <section className="public-catalogue-state">
        <h1>Partner not found</h1>
        <p>This business is not currently published in Accqui Rewards.</p>
        <Link href="/discover">Browse published partners</Link>
      </section>
    </div>
  );
}
