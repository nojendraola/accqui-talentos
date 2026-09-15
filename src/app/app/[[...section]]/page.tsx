import type { Metadata } from "next";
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
  WalletCards,
} from "lucide-react";
import { DiscoveryFilters } from "@/components/rewards/DiscoveryFilters";
import { EventsEntryCard } from "@/components/events/EventsEntryCard";
import { PartnersJourneyNav } from "@/components/events/PartnersJourneyNav";
import { isPreviewEnabled, isOnSale } from "@/lib/events/preview-fixtures";
import { listCatalogueEvents } from "@/lib/events/catalogue";
// The Partners area renders the shared journey navigation and Events entry
// card, so it needs their stylesheet as well as the Events subtree does.
import "@/app/designs/events.css";
import { pointsActivity, rewardPartners } from "@/lib/rewards/catalogue";

type Props = { params: Promise<{ section?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const section = (await params).section?.[0] ?? "home";
  const names: Record<string, string> = { discover: "Discover", rewards: "Rewards", journeys: "Journeys", rent: "Rent rewards", activity: "Points activity", account: "Your account", partner: "Partner" };
  return { title: names[section] ?? "Rewards" };
}

function PageHead({ eyebrow, title, copy, action }: { eyebrow: string; title: string; copy: string; action?: React.ReactNode }) {
  return <div className="rewards-page-head"><div><span>{eyebrow}</span><h1>{title}</h1><p>{copy}</p></div>{action}</div>;
}

function BalanceCard() {
  return (
    <section className="rewards-balance-card">
      <div className="rewards-balance-card__top"><span>Your Accqui Points</span><Sparkles size={20} /></div>
      <strong>2,470</strong>
      <p>About £12.35 in reference value</p>
      <div className="rewards-balance-card__split"><span><b>1,000</b> pending</span><span><b>3</b> rewards ready</span></div>
      <Link href="/app/rewards">Use your points <ArrowRight size={17} /></Link>
    </section>
  );
}

function ActivityList({ limit = pointsActivity.length }: { limit?: number }) {
  return <div className="rewards-list">{pointsActivity.slice(0, limit).map((item) => <div className="rewards-list-row" key={item.id}><span className={item.points > 0 ? "is-positive" : "is-negative"}>{item.state === "pending" ? <Clock3 size={19} /> : <CircleCheck size={19} />}</span><div><strong>{item.title}</strong><span>{item.detail} · {item.date}</span></div><b className={item.state === "pending" ? "is-pending" : ""}>+{item.points.toLocaleString()}</b></div>)}</div>;
}

function HomePage() {
  return <>
    <div className="rewards-preview-bar"><BadgeCheck size={17} /><span>Web preview uses the same governed product model as the mobile app. Live financial actions remain disabled until staging identity is connected.</span></div>
    <PageHead eyebrow="Good afternoon" title="Make renting feel more rewarding." copy="Discover good places nearby, earn for verified activity and keep every point easy to understand." action={<Link className="rewards-head-link" href="/app/activity">Points activity <ChevronRight size={17} /></Link>} />
    <div className="rewards-hero-grid"><BalanceCard /><section className="rewards-rent-card"><span className="rewards-card-icon"><Building2 size={22} /></span><div><span>September rent</span><h2>Evidence received</h2><p>We’ll check it without contacting your landlord, agency, friend or accommodation provider.</p></div><div className="rewards-progress"><i style={{ width: "66%" }} /><span>Review in progress</span></div><Link href="/app/rent">Track verification <ArrowRight size={17} /></Link></section></div>
    <div className="rewards-section-head"><div><span>Picked for your area</span><h2>Worth stepping outside for</h2></div><Link href="/app/discover">See everything <ArrowRight size={17} /></Link></div>
    <div className="rewards-feature-strip">{rewardPartners.slice(0, 3).map((partner) => <Link href={`/app/partner/${partner.slug}`} key={partner.slug} className="rewards-feature-card" style={{ background: partner.tint }}><span>{partner.category} · {partner.distance}</span><h3>{partner.name}</h3><strong>{partner.headline}</strong><p>Earn {partner.points} points when the visit is confirmed</p><ArrowRight size={20} /></Link>)}</div>
    <div className="rewards-section-head"><div><span>Keep coming back</span><h2>Your active journeys</h2></div><Link href="/app/journeys">View journeys <ArrowRight size={17} /></Link></div>
    <section className="rewards-journey-card"><div className="rewards-journey-card__mark">G</div><div><span>Green Room Kitchen</span><h3>One more visit unlocks a free side</h3><p>1 of 2 visits · 22 days left</p></div><div className="rewards-journey-dots"><i className="done" /><i /><span>1/2</span></div></section>
    <div className="rewards-section-head"><div><span>Clear by design</span><h2>Recent points activity</h2></div><Link href="/app/activity">See the ledger <ArrowRight size={17} /></Link></div><ActivityList limit={3} />
  </>;
}

// The customer's PARTNERS AREA. This is the screen the approved design calls
// "partners" — local partner discovery for a renter — and it is a different
// surface from the public /partners page, which is merchant acquisition and is
// deliberately left untouched.
//
// When the Events preview is on, this is where the journey starts: the shared
// journey navigation (including My tickets) and an entry point into Events.
// When it is off, this renders exactly as it did before.
async function DiscoverPage() {
  const eventsPreview = isPreviewEnabled();
  const onSaleCount = eventsPreview ? (await listCatalogueEvents()).filter(isOnSale).length : 0;
  return (
    <>
      {eventsPreview ? <PartnersJourneyNav active="partners" /> : null}
      <PageHead eyebrow="Local discovery" title="Find a new favourite." copy="Independent places, useful everyday offers and reasons to return—ordered around you, not who paid for placement." />
      {eventsPreview ? <EventsEntryCard count={onSaleCount} /> : null}
      <DiscoveryFilters partners={rewardPartners} />
    </>
  );
}

function RewardsPage() {
  const cards = [
    { icon: CreditCard, title: "£5 local voucher", cost: "1,000 pts", copy: "Choose an eligible nearby partner", tone: "#ffdfb8" },
    { icon: Gift, title: "Coffee on us", cost: "600 pts", copy: "At selected independent cafés", tone: "#d5e6ff" },
    { icon: WalletCards, title: "Accqui membership", cost: "In your wallet", copy: "Show your live card at participating places", tone: "#cfe8dc" },
  ];
  return <><PageHead eyebrow="Your wallet" title="Use points for something real." copy="Every reward shows its value, funding source and restrictions before you commit." action={<div className="rewards-mini-balance"><span>Available</span><strong>2,470 pts</strong></div>} /><div className="rewards-reward-grid">{cards.map((card) => { const Icon = card.icon; return <article className="rewards-reward-card" key={card.title} style={{ background: card.tone }}><Icon size={25} /><span>{card.cost}</span><h2>{card.title}</h2><p>{card.copy}</p><button disabled>Available after staging connection</button></article>; })}</div><section className="rewards-membership-card"><div className="rewards-membership-brand">ACCQUI <span>REWARDS</span></div><div className="rewards-membership-points"><span>POINTS</span><strong>2,470</strong></div><div className="rewards-membership-line" /><div><span>MEMBER</span><strong>ACQ-4827-1936</strong></div><div className="rewards-membership-code">▌▌ ▌ ▌▌▌ ▌ ▌▌ ▌▌▌ ▌ ▌▌ ▌ ▌▌▌</div></section><div className="rewards-inline-actions"><button disabled>Add to Apple Wallet</button><button disabled>Add to Google Wallet</button></div></>;
}

function JourneysPage() {
  return <><PageHead eyebrow="Return & unlock" title="Good habits, better local places." copy="Partner-funded journeys reward repeat visits without nudging you to overspend." /><div className="rewards-journeys-grid">{rewardPartners.slice(0, 4).map((partner, index) => <article className="rewards-journey-detail" key={partner.slug}><div className="rewards-journey-detail__top"><span style={{ background: partner.tint }}>{partner.name.slice(0, 1)}</span><div><small>{partner.category}</small><h2>{partner.name}</h2></div><Heart size={20} /></div><p>{partner.repeatVisit}</p><div className="rewards-journey-track"><i style={{ width: `${index % 2 ? 66 : 40}%` }} /></div><div><span>{index % 2 ? "2 of 3 visits" : "1 of 2 visits"}</span><strong>{index % 2 ? "18" : "22"} days left</strong></div></article>)}</div></>;
}

function RentPage() {
  const steps = [
    { icon: Building2, title: "Who do you pay?", copy: "Landlord, letting agency, friend or student accommodation", state: "Complete" },
    { icon: UploadCloud, title: "Show the payment", copy: "Upload a statement, receipt or accommodation confirmation", state: "Received" },
    { icon: ShieldCheck, title: "Private review", copy: "Sensitive details are minimised and evidence is access-controlled", state: "In review" },
    { icon: CalendarCheck2, title: "Monthly reward", copy: "Eligible payments can earn 1,000 Accqui Points", state: "Next" },
  ];
  return <><PageHead eyebrow="Rent rewards" title="Prove rent simply—wherever it was paid from." copy="Built for UK renters and international students, with no landlord or accommodation integration required." /><section className="rewards-rent-summary"><div><span>Current month</span><h2>September evidence received</h2><p>Submitted 10 September · expected review by 12 September</p></div><strong>+1,000 <span>points pending</span></strong></section><div className="rewards-rent-steps">{steps.map((step, index) => { const Icon = step.icon; return <article key={step.title}><span className="rewards-step-number">0{index + 1}</span><Icon size={24} /><div><h3>{step.title}</h3><p>{step.copy}</p></div><b>{step.state}</b></article>; })}</div><section className="rewards-evidence-note"><FileCheck2 size={24} /><div><h2>Accepted for v1</h2><p>Bank statement, transfer receipt, tenancy ledger, landlord or agency receipt, university accommodation invoice, or an overseas payment confirmation. You can hide unrelated transactions.</p></div></section></>;
}

function ActivityPage() {
  return <><PageHead eyebrow="Your points" title="Nothing hidden in the balance." copy="Every earning, pending award, redemption and reversal appears here with its source and state." action={<div className="rewards-mini-balance"><span>Available</span><strong>2,470 pts</strong></div>} /><div className="rewards-ledger-summary"><div><span>Confirmed earned</span><strong>3,270</strong></div><div><span>Used</span><strong>800</strong></div><div><span>Pending</span><strong>1,000</strong></div></div><ActivityList /><section className="rewards-evidence-note"><ReceiptText size={24} /><div><h2>An auditable ledger</h2><p>Accqui never edits a points amount in place. Corrections are recorded as linked entries, so your history remains understandable.</p></div></section></>;
}

function AccountPage() {
  return <><PageHead eyebrow="Membership" title="Your Accqui account." copy="One free account across web, iOS and Android, with controls for privacy and communications." /><div className="rewards-settings-list">{[
    ["Membership", "ACQ-4827-1936 · Free", "/app/rewards"],
    ["Rent profile", "Pays a student accommodation provider", "/app/rent"],
    ["Home area", "Leicester · 2-mile discovery radius", "/app/discover"],
    ["Notifications", "Rent updates and saved places", "/portal/settings"],
    ["Privacy & your data", "Export or delete your information", "/portal/data"],
  ].map(([title, copy, href]) => <Link href={href} key={title}><div><strong>{title}</strong><span>{copy}</span></div><ChevronRight size={19} /></Link>)}</div><form action="/auth/signout" method="post"><button className="rewards-signout" type="submit">Sign out</button></form></>;
}

// A single partner INSIDE the customer's Partners area, so the journey
// navigation (including My tickets) belongs here too.
function PartnerPage({ slug }: { slug?: string }) {
  const partner = rewardPartners.find((item) => item.slug === slug) ?? rewardPartners[0];
  return <>{isPreviewEnabled() ? <PartnersJourneyNav active="partners" /> : null}<Link className="rewards-back" href="/app/discover">← Back to discovery</Link><section className="rewards-partner-hero" style={{ background: partner.tint }}><span>{partner.category} · {partner.distance}</span><h1>{partner.name}</h1><p>{partner.area}</p><div><MapPin size={18} /> Open today · directions available at launch</div></section><div className="rewards-partner-grid"><section><span className="rewards-kicker">Member offer</span><h2>{partner.headline}</h2><p>{partner.detail}</p><div className="rewards-offer-value"><strong>Earn {partner.points} points</strong><span>when the visit is confirmed</span></div><button disabled>Reserve after staging connection</button></section><section><span className="rewards-kicker">Come back bonus</span><Repeat2 size={26} /><h2>{partner.repeatVisit}</h2><p>Progress starts only after a staff-verified visit. The partner funds this journey.</p></section></div><section className="rewards-terms"><h2>Before you use it</h2><p>Show your Accqui membership before paying. One use per member unless the offer says otherwise. The business may exclude special events or already-discounted items. Full terms are shown again before redemption.</p></section></>;
}

export default async function RewardsPageRouter({ params }: Props) {
  const segments = (await params).section ?? [];
  const page = segments[0] ?? "home";
  if (page === "discover") return <DiscoverPage />;
  if (page === "rewards") return <RewardsPage />;
  if (page === "journeys") return <JourneysPage />;
  if (page === "rent") return <RentPage />;
  if (page === "activity") return <ActivityPage />;
  if (page === "account") return <AccountPage />;
  if (page === "partner") return <PartnerPage slug={segments[1]} />;
  return <HomePage />;
}

