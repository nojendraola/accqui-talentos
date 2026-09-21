import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CalendarCheck2,
  ChevronRight,
  CircleCheck,
  Clock3,
  CreditCard,
  FileCheck2,
  Gift,
  Heart,
  MapPin,
  ReceiptText,
  Repeat2,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import { DiscoveryFilters } from "@/components/rewards/DiscoveryFilters";
import { VisitCheckInForm } from "@/components/rewards/VisitCheckInForm";
import { getMemberFavourites, isVisitCheckInEnabled } from "@/lib/rewards/gateway";
import type { PointsActivity } from "@/lib/rewards/catalogue";
import { getRewardsViewModel, type RewardsViewModel } from "@/lib/rewards/view-model";
import { EventsEntryCard } from "@/components/events/EventsEntryCard";
import { PartnersJourneyNav } from "@/components/events/PartnersJourneyNav";
import { isEventsSurfaceEnabled, isOnSale } from "@/lib/events/preview-fixtures";
import { listCatalogueEvents } from "@/lib/events/catalogue";
// The Partners area renders the shared journey navigation and Events entry
// card, so it needs their stylesheet as well as the Events subtree does.
import "@/app/designs/events.css";

type Props = { params: Promise<{ section?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const section = (await params).section?.[0] ?? "home";
  const names: Record<string, string> = { discover: "Discover", rewards: "Rewards", journeys: "Journeys", rent: "Rent rewards", activity: "Points activity", account: "Your account", partner: "Partner" };
  return { title: names[section] ?? "Rewards" };
}

function PageHead({ eyebrow, title, copy, action }: { eyebrow: string; title: string; copy: string; action?: React.ReactNode }) {
  return <div className="rewards-page-head"><div><span>{eyebrow}</span><h1>{title}</h1><p>{copy}</p></div>{action}</div>;
}

function BalanceCard({ rewards }: { rewards: RewardsViewModel }) {
  const ready = rewards.offers.filter((offer) => (offer.pointsCost ?? Number.POSITIVE_INFINITY) <= rewards.balance.available).length;
  return (
    <section className="rewards-balance-card">
      <div className="rewards-balance-card__top"><span>Your Accqui Points</span><Sparkles size={20} /></div>
      <strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.available.toLocaleString()}</strong>
      <p>{rewards.mode === "unavailable" ? "Live balance is temporarily unavailable" : `About £${(rewards.balance.available / 200).toFixed(2)} in reference value`}</p>
      <div className="rewards-balance-card__split"><span><b>{rewards.balance.pending.toLocaleString()}</b> pending</span><span><b>{ready}</b> rewards ready</span></div>
      <Link href="/app/rewards">Use your points <ArrowRight size={17} /></Link>
    </section>
  );
}

function ActivityList({ items, limit = items.length }: { items: readonly PointsActivity[]; limit?: number }) {
  if (items.length === 0) return <div className="rewards-list"><div className="rewards-list-row"><div><strong>No points activity yet</strong><span>Verified earnings and redemptions will appear here.</span></div></div></div>;
  return <div className="rewards-list">{items.slice(0, limit).map((item) => <div className="rewards-list-row" key={item.id}><span className={item.points > 0 ? "is-positive" : "is-negative"}>{item.state === "pending" ? <Clock3 size={19} /> : <CircleCheck size={19} />}</span><div><strong>{item.title}</strong><span>{item.detail} · {item.date}</span></div><b className={item.state === "pending" ? "is-pending" : ""}>{item.points > 0 ? "+" : ""}{item.points.toLocaleString()}</b></div>)}</div>;
}

function HomePage({ rewards }: { rewards: RewardsViewModel }) {
  const activeJourney = rewards.journeys.find((journey) => !journey.completed);
  return <>
    <div className="rewards-preview-bar"><BadgeCheck size={17} /><span>{rewards.mode === "live" ? "Your balance and activity are loaded from Accqui’s governed Rewards ledger." : rewards.mode === "preview" ? "Design preview: sample content is isolated from real accounts." : "The Rewards service is temporarily unavailable. No sample balance is being shown in its place."}</span></div>
    <PageHead eyebrow="Good afternoon" title="Make renting feel more rewarding." copy="Discover good places nearby, earn for verified activity and keep every point easy to understand." action={<Link className="rewards-head-link" href="/app/activity">Points activity <ChevronRight size={17} /></Link>} />
    <div className="rewards-hero-grid"><BalanceCard rewards={rewards} /><section className="rewards-rent-card"><span className="rewards-card-icon"><Building2 size={22} /></span><div><span>Rent rewards</span><h2>Simple evidence review</h2><p>Show an eligible rent payment without connecting a landlord, agent or accommodation provider.</p></div><div className="rewards-progress"><i style={{ width: "0%" }} /><span>Open your rent status</span></div><Link href="/app/rent">View rent rewards <ArrowRight size={17} /></Link></section></div>
    <div className="rewards-section-head"><div><span>Picked for your area</span><h2>Worth stepping outside for</h2></div><Link href="/app/discover">See everything <ArrowRight size={17} /></Link></div>
    {rewards.partners.length > 0 ? <div className="rewards-feature-strip">{rewards.partners.slice(0, 3).map((partner) => <Link href={`/app/partner/${partner.slug}`} key={partner.slug} className="rewards-feature-card" style={{ background: partner.tint }}><span>{partner.category} · {partner.distance}</span><h3>{partner.name}</h3><strong>{partner.headline}</strong><p>Earn {partner.points} points when the visit is confirmed</p><ArrowRight size={20} /></Link>)}</div> : <section className="rewards-launch-empty rewards-launch-empty--compact"><MapPin size={22} /><div><strong>{rewards.mode === "unavailable" ? "Discovery is temporarily unavailable" : "Local partners are on the way"}</strong><p>{rewards.mode === "unavailable" ? "We could not load the live catalogue. Try again shortly." : "Published places and their verified offers will appear here."}</p></div><Link href="/app/discover">Open discovery <ArrowRight size={16} /></Link></section>}
    <div className="rewards-section-head"><div><span>Keep coming back</span><h2>Your active journeys</h2></div><Link href="/app/journeys">View journeys <ArrowRight size={17} /></Link></div>
    {activeJourney ? <section className="rewards-journey-card"><div className="rewards-journey-card__mark">{activeJourney.partnerName.slice(0, 1)}</div><div><span>{activeJourney.partnerName}</span><h3>{activeJourney.title}</h3><p>{activeJourney.visits} of {activeJourney.target} visits · {activeJourney.completionBonus.toLocaleString()} bonus points</p></div><div className="rewards-journey-dots"><i className={activeJourney.visits > 0 ? "done" : ""} /><i /><span>{activeJourney.visits}/{activeJourney.target}</span></div></section> : <section className="rewards-launch-empty rewards-launch-empty--compact"><Repeat2 size={22} /><div><strong>{rewards.mode === "unavailable" ? "Journeys are temporarily unavailable" : "No active journeys yet"}</strong><p>{rewards.mode === "unavailable" ? "We could not load your live journey status. Try again shortly." : "Return journeys will appear after participating partners publish them."}</p></div><Link href="/app/journeys">View journeys <ArrowRight size={16} /></Link></section>}
    <div className="rewards-section-head"><div><span>Clear by design</span><h2>Recent points activity</h2></div><Link href="/app/activity">See the ledger <ArrowRight size={17} /></Link></div><ActivityList items={rewards.activity} limit={3} />
  </>;
}

// The customer's PARTNERS AREA. This is the screen the approved design calls
// "partners" — local partner discovery for a renter — and it is a different
// surface from the public /partners page, which is merchant acquisition and is
// deliberately left untouched.
//
// The partners and favourites come from the live Rewards view model (WEB-01).
// When the Events preview is on, this is also where the journey starts: the
// shared journey navigation (including My tickets) and an entry into Events.
// With the preview off, this renders exactly as main does.
async function DiscoverPage({ rewards }: { rewards: RewardsViewModel }) {
  let favourites: string[] | null = null;
  if (rewards.mode === "live") {
    try { favourites = await getMemberFavourites(); } catch { /* Unknown is not an empty saved list. */ }
  }
  // ENABLEMENT, not preview. The journey navigation and the Events entry point
  // are part of the real customer journey, so they follow whether the Events
  // surfaces exist — not whether sample data is permitted. Leaving these on the
  // preview flag is what emptied Discover in hosted staging: the pages were
  // live and the only way in had vanished.
  const eventsEnabled = isEventsSurfaceEnabled();
  // The entry point must survive a catalogue that cannot be counted. A failure
  // here is a reason to show no number, never a reason to hide the way in to
  // events that are genuinely on sale.
  let onSaleCount: number | null = null;
  if (eventsEnabled) {
    try {
      onSaleCount = (await listCatalogueEvents()).filter(isOnSale).length;
    } catch {
      onSaleCount = null;
    }
  }
  return (
    <>
      {eventsEnabled ? <PartnersJourneyNav active="partners" /> : null}
      <PageHead eyebrow="Local discovery" title="Find a new favourite." copy="Explore independent places, everyday offers and reasons to return." />
      {eventsEnabled ? <EventsEntryCard count={onSaleCount} /> : null}
      <DiscoveryFilters partners={[...rewards.partners]} initialFavourites={favourites} />
    </>
  );
}

function RewardsPage({ rewards }: { rewards: RewardsViewModel }) {
  const cards = rewards.offers.slice(0, 6).map((offer) => ({ icon: offer.type === "gift" ? Gift : CreditCard, title: offer.title, cost: offer.pointsCost === undefined ? "Member offer" : `${offer.pointsCost.toLocaleString()} pts`, copy: `${offer.partnerName} · ${offer.description}`, tone: /^#[0-9a-f]{6}$/i.test(offer.tint) ? offer.tint : "#d5e6ff" }));
  return <><PageHead eyebrow="Your wallet" title="Use points for something real." copy="Every reward shows its value, funding source and restrictions before you commit." action={<div className="rewards-mini-balance"><span>Available</span><strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.available.toLocaleString()} pts</strong></div>} />{cards.length > 0 ? <div className="rewards-reward-grid">{cards.map((card) => { const Icon = card.icon; return <article className="rewards-reward-card" key={`${card.title}-${card.copy}`} style={{ background: card.tone }}><Icon size={25} /><span>{card.cost}</span><h2>{card.title}</h2><p>{card.copy}</p><button disabled>Redemption opens after staged write approval</button></article>; })}</div> : <section className="rewards-launch-empty"><Gift size={24} /><div><strong>{rewards.mode === "unavailable" ? "Rewards are temporarily unavailable" : "No rewards are available yet"}</strong><p>{rewards.mode === "unavailable" ? "Your points remain safe. Try loading the live catalogue again shortly." : "Published partner rewards and their full points cost will appear here. Your membership card is still available below."}</p></div><Link href="/app/discover">Explore partners <ArrowRight size={16} /></Link></section>}<section className="rewards-membership-card"><div className="rewards-membership-brand">ACCQUI <span>REWARDS</span></div><div className="rewards-membership-points"><span>POINTS</span><strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.available.toLocaleString()}</strong></div><div className="rewards-membership-line" /><div><span>MEMBER</span><strong>Your Accqui membership</strong></div><div className="rewards-membership-code">Wallet pass activation pending</div></section><div className="rewards-inline-actions"><button disabled>Add to Apple Wallet</button><button disabled>Add to Google Wallet</button></div></>;
}

function JourneysPage({ rewards }: { rewards: RewardsViewModel }) {
  return <><PageHead eyebrow="Return & unlock" title="Good habits, better local places." copy="Partner-funded journeys reward repeat visits without nudging you to overspend." /><VisitCheckInForm enabled={isVisitCheckInEnabled()} initialIdempotencyKey={randomUUID()} />{rewards.journeys.length > 0 ? <div className="rewards-journeys-grid">{rewards.journeys.map((journey) => <article className="rewards-journey-detail" key={journey.id}><div className="rewards-journey-detail__top"><span>{journey.partnerName.slice(0, 1)}</span><div><small>{journey.completed ? "Completed" : "Active journey"}</small><h2>{journey.partnerName}</h2></div><Heart size={20} /></div><p>{journey.description}</p><div className="rewards-journey-track"><i style={{ width: `${Math.min(100, (journey.visits / journey.target) * 100)}%` }} /></div><div><span>{journey.visits} of {journey.target} visits</span><strong>{journey.completionBonus.toLocaleString()} bonus pts</strong></div></article>)}</div> : <section className="rewards-launch-empty"><Repeat2 size={24} /><div><strong>{rewards.mode === "unavailable" ? "Journeys are temporarily unavailable" : "No journeys to join yet"}</strong><p>{rewards.mode === "unavailable" ? "We could not load the live journey catalogue. Try again shortly." : "Participating places will publish clear visit goals and completion bonuses here."}</p></div><Link href="/app/discover">Discover places <ArrowRight size={16} /></Link></section>}</>;
}

function RentPage() {
  const steps = [
    { icon: Building2, title: "Who do you pay?", copy: "Landlord, letting agency, friend or student accommodation", state: "Step 1" },
    { icon: UploadCloud, title: "Show the payment", copy: "Upload a statement, receipt or accommodation confirmation when submissions open", state: "Step 2" },
    { icon: ShieldCheck, title: "Private review", copy: "Your evidence will be reviewed against the published eligibility rules", state: "Step 3" },
    { icon: CalendarCheck2, title: "Receive your reward", copy: "Eligible awards will appear in your points activity after confirmation", state: "Step 4" },
  ];
  return <><PageHead eyebrow="Rent rewards" title="Prove rent simply—wherever it was paid from." copy="Built for UK renters and international students, with no landlord or accommodation integration required." /><section className="rewards-rent-summary"><div><span>Coming soon</span><h2>Rent submissions are not open yet</h2><p>Your submission history is not available on the website yet. Check points activity for any confirmed or pending awards.</p></div><Link href="/app/activity">View points activity</Link></section><div className="rewards-rent-steps">{steps.map((step, index) => { const Icon = step.icon; return <article key={step.title}><span className="rewards-step-number">0{index + 1}</span><Icon size={24} /><div><h3>{step.title}</h3><p>{step.copy}</p></div><b>{step.state}</b></article>; })}</div><section className="rewards-evidence-note"><FileCheck2 size={24} /><div><h2>Prepare your evidence</h2><p>Keep your payment confirmation and tenancy or accommodation documents ready. Accepted documents and eligibility rules will be shown when submissions open.</p></div></section></>;
}

function ActivityPage({ rewards }: { rewards: RewardsViewModel }) {
  const used = Math.abs(rewards.activity.filter((item) => item.points < 0).reduce((sum, item) => sum + item.points, 0));
  return <><PageHead eyebrow="Your points" title="Nothing hidden in the balance." copy="Every earning, pending award, redemption and reversal appears here with its source and state." action={<div className="rewards-mini-balance"><span>Available</span><strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.available.toLocaleString()} pts</strong></div>} /><div className="rewards-ledger-summary"><div><span>Confirmed earned</span><strong>{rewards.balance.confirmed.toLocaleString()}</strong></div><div><span>Used</span><strong>{used.toLocaleString()}</strong></div><div><span>Pending</span><strong>{rewards.balance.pending.toLocaleString()}</strong></div></div><ActivityList items={rewards.activity} /><section className="rewards-evidence-note"><ReceiptText size={24} /><div><h2>An auditable ledger</h2><p>Accqui never edits a points amount in place. Corrections are recorded as linked entries, so your history remains understandable.</p></div></section></>;
}

function AccountPage() {
  return <><PageHead eyebrow="Membership" title="Your Accqui account." copy="One free account across web, iOS and Android, with controls for privacy and communications." /><div className="rewards-settings-list">{[
    ["Membership", "Free Accqui account", "/app/rewards"],
    ["Rent rewards", "View availability and how verification will work", "/app/rent"],
    ["Discover", "Browse available partners and offers", "/app/discover"],
    ["Notifications", "Rent updates and saved places", "/portal/settings"],
    ["Privacy & your data", "Export or delete your information", "/portal/data"],
  ].map(([title, copy, href]) => <Link href={href} key={title}><div><strong>{title}</strong><span>{copy}</span></div><ChevronRight size={19} /></Link>)}</div><form action="/auth/signout" method="post"><button className="rewards-signout" type="submit">Sign out</button></form></>;
}

// A single partner INSIDE the customer's Partners area, so the journey
// navigation (including My tickets) belongs here too. The partner itself comes
// from the live catalogue.
function PartnerPage({ slug, rewards }: { slug?: string; rewards: RewardsViewModel }) {
  const partner = rewards.partners.find((item) => item.slug === slug);
  if (!partner) return <>{isEventsSurfaceEnabled() ? <PartnersJourneyNav active="partners" /> : null}<Link className="rewards-back" href="/app/discover">← Back to discovery</Link><PageHead eyebrow="Local discovery" title="Partner unavailable" copy="This partner is not currently published in the live catalogue." /></>;
  return <>{isEventsSurfaceEnabled() ? <PartnersJourneyNav active="partners" /> : null}<Link className="rewards-back" href="/app/discover">← Back to discovery</Link><section className="rewards-partner-hero" style={{ background: partner.tint }}><span>{partner.category} · {partner.distance}</span><h1>{partner.name}</h1><p>{partner.area}</p><div><MapPin size={18} /> Open today · directions available at launch</div></section><div className="rewards-partner-grid"><section><span className="rewards-kicker">Member offer</span><h2>{partner.headline}</h2><p>{partner.detail}</p><div className="rewards-offer-value"><strong>Earn {partner.points} points</strong><span>when the visit is confirmed</span></div><button disabled>Reserve after staging connection</button></section><section><span className="rewards-kicker">Come back bonus</span><Repeat2 size={26} /><h2>{partner.repeatVisit}</h2><p>Progress starts only after a staff-verified visit. The partner funds this journey.</p></section></div><section className="rewards-terms"><h2>Before you use it</h2><p>Show your Accqui membership before paying. One use per member unless the offer says otherwise. The business may exclude special events or already-discounted items. Full terms are shown again before redemption.</p></section></>;
}

export default async function RewardsPageRouter({ params }: Props) {
  const segments = (await params).section ?? [];
  const page = segments[0] ?? "home";
  const rewards = await getRewardsViewModel();
  if (page === "discover") return <DiscoverPage rewards={rewards} />;
  if (page === "rewards") return <RewardsPage rewards={rewards} />;
  if (page === "journeys") return <JourneysPage rewards={rewards} />;
  if (page === "rent") return <RentPage />;
  if (page === "activity") return <ActivityPage rewards={rewards} />;
  if (page === "account") return <AccountPage />;
  if (page === "partner") return <PartnerPage slug={segments[1]} rewards={rewards} />;
  return <HomePage rewards={rewards} />;
}
