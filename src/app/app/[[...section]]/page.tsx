/* eslint-disable @next/next/no-img-element -- Official partner logos are served through Accqui's strict allowlisted proxy. */
import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Building2,
  ChevronRight,
  CircleCheck,
  Clock3,
  CreditCard,
  Gift,
  Heart,
  MapPin,
  ReceiptText,
  Repeat2,
  Sparkles,
} from "lucide-react";
import { DiscoveryFilters } from "@/components/rewards/DiscoveryFilters";
import { CatalogueRefresh } from "@/components/rewards/CatalogueRefresh";
import { PartnerRecentView } from "@/components/rewards/PartnerRecentView";
import { WonVouchers } from "@/components/rewards/WonVouchers";
import { VisitCheckInForm } from "@/components/rewards/VisitCheckInForm";
import { RentEvidencePanel } from "@/components/rewards/RentEvidencePanel";
import { OfferDetailPage, VoucherPage } from "@/components/rewards/RedemptionPages";
import { RenterClubConfirmationPage, RenterClubHistoryPage, RenterClubMembership } from "@/components/rewards/RenterClubPages";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { isMemberConsentFlowEnabled } from "@/lib/rewards/consent-flow";
import { DeleteAccountForm } from "@/components/rewards/DeleteAccountForm";
import { isRewardsAccountDeletionEnabled } from "@/lib/rewards/account-deletion";
import { getMemberDiscoveryState, getMemberRedemptions, isRedemptionEnabled, isVisitCheckInEnabled, type MemberRedemption } from "@/lib/rewards/gateway";
import { REDEMPTION_STATUS_LABEL, redemptionIsOpen } from "@/lib/rewards/redemption-copy";
import type { PointsActivity } from "@/lib/rewards/catalogue";
import { getRewardsViewModel, type RewardsViewModel } from "@/lib/rewards/view-model";
import { EventsEntryCard } from "@/components/events/EventsEntryCard";
import { PartnersJourneyNav } from "@/components/events/PartnersJourneyNav";
import { isEventsSurfaceEnabled, isOnSale } from "@/lib/events/preview-fixtures";
import { listCatalogueEvents } from "@/lib/events/catalogue";
import { enrichPartnersWithGoogle } from "@/lib/rewards/google-places";
import { discoveryPartners, partnerVisitHours } from "@/lib/rewards/discovery-partners";
import { isLocationRadiusDiscoveryEnabled } from "@/lib/rewards/discovery-config";
// The Partners area renders the shared journey navigation and Events entry
// card, so it needs their stylesheet as well as the Events subtree does.
import "@/app/designs/events.css";

type Props = { params: Promise<{ section?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const section = (await params).section?.[0] ?? "home";
  const names: Record<string, string> = { discover: "Discover", rewards: "Rewards", "local-offers": "Your local offers", journeys: "Journeys", rent: "Rent rewards", activity: "Points activity", account: "Your account", partner: "Partner", offer: "Reward", vouchers: "Your voucher" };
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
      <div className="rewards-balance-card__split"><span><b>{rewards.mode === "unavailable" ? "—" : rewards.balance.pending.toLocaleString()}</b> pending</span><span><b>{rewards.mode === "unavailable" ? "—" : ready}</b> rewards within balance</span></div>
      <Link href="/app/rewards">Use your points <ArrowRight size={17} /></Link>
    </section>
  );
}

function ActivityList({ items, limit = items.length, unavailable = false }: { items: readonly PointsActivity[]; limit?: number; unavailable?: boolean }) {
  if (unavailable) return <p className="rewards-evidence-note" role="status">Points activity is temporarily unavailable. No balance or history has been estimated. Reload to check the live ledger.</p>;
  if (items.length === 0) return <div className="rewards-list"><div className="rewards-list-row"><div><strong>No points activity yet</strong><span>Confirmed earnings and redemptions will appear here.</span></div></div></div>;
  return <div className="rewards-list">{items.slice(0, limit).map((item) => <div className="rewards-list-row" key={item.id}><span className={item.points > 0 ? "is-positive" : "is-negative"}>{item.state === "pending" ? <Clock3 size={19} /> : <CircleCheck size={19} />}</span><div><strong>{item.title}</strong><span>{item.detail} · {item.date}</span></div><b className={item.state === "pending" ? "is-pending" : ""}>{item.points > 0 ? "+" : ""}{item.points.toLocaleString()}</b></div>)}</div>;
}

function HomePage({ rewards, won }: { rewards: RewardsViewModel; won?: React.ReactNode }) {
  const activeJourney = rewards.journeys.find((journey) => !journey.completed);
  const journeysOn = isVisitCheckInEnabled();
  return <>
    <div className="rewards-preview-bar"><BadgeCheck size={17} /><span>{rewards.mode === "live" ? "Your balance and activity are loaded from Accqui’s governed Rewards ledger." : rewards.mode === "preview" ? "Design preview: sample content is isolated from real accounts." : "The Rewards service is temporarily unavailable. No sample balance is being shown in its place."}</span></div>
    <PageHead eyebrow="Welcome back" title="Make renting feel more rewarding." copy="Discover good places nearby, earn from eligible activity and keep every point easy to understand." action={<Link className="rewards-head-link" href="/app/activity">Points activity <ChevronRight size={17} /></Link>} />
    <RenterClubMembership rewards={rewards} />
    {won}
    <div className="rewards-hero-grid"><BalanceCard rewards={rewards} /><section className="rewards-rent-card"><span className="rewards-card-icon"><Building2 size={22} /></span><div><span>Rent rewards</span><h2>Earn points for paying rent</h2><p>Add evidence for one month’s rent. Earn 1 point for each whole £1 verified, up to 1,500 points per month, ready to spend when the checks pass.</p></div><Link href="/app/rent">Submit rent evidence <ArrowRight size={17} /></Link></section></div>
    <div className="rewards-section-head"><div><span>Picked for your area</span><h2>Worth stepping outside for</h2></div><Link href="/app/discover">See everything <ArrowRight size={17} /></Link></div>
    {rewards.partners.length > 0 ? <div className="rewards-feature-strip">{rewards.partners.slice(0, 3).map((partner) => <Link href={`/app/partner/${partner.slug}`} key={partner.slug} className="rewards-feature-card" style={{ background: partner.tint }}><span>{partner.category}</span><h3>{partner.name}</h3><strong>{partner.headline}</strong><p>{partner.area}</p><ArrowRight size={20} /></Link>)}</div> : <section className="rewards-launch-empty rewards-launch-empty--compact"><MapPin size={22} /><div><strong>{rewards.mode === "unavailable" ? "Discovery is temporarily unavailable" : "Local partners are on the way"}</strong><p>{rewards.mode === "unavailable" ? "We could not load the live catalogue. Try again shortly." : "Published places and their verified offers will appear here."}</p></div><Link href="/app/discover">Open discovery <ArrowRight size={16} /></Link></section>}
    {journeysOn ? <><div className="rewards-section-head"><div><span>Keep coming back</span><h2>Your active journeys</h2></div><Link href="/app/journeys">View journeys <ArrowRight size={17} /></Link></div>
    {activeJourney ? <section className="rewards-journey-card"><div className="rewards-journey-card__mark">{activeJourney.partnerName.slice(0, 1)}</div><div><span>{activeJourney.partnerName}</span><h3>{activeJourney.title}</h3><p>{activeJourney.visits} of {activeJourney.target} visits · {activeJourney.completionBonus.toLocaleString()} bonus points</p></div><div className="rewards-journey-dots"><i className={activeJourney.visits > 0 ? "done" : ""} /><i /><span>{activeJourney.visits}/{activeJourney.target}</span></div></section> : <section className="rewards-launch-empty rewards-launch-empty--compact"><Repeat2 size={22} /><div><strong>{rewards.mode === "unavailable" ? "Journeys are temporarily unavailable" : "No active journeys yet"}</strong><p>{rewards.mode === "unavailable" ? "We could not load your live journey status. Try again shortly." : "Return journeys will appear after participating partners publish them."}</p></div><Link href="/app/journeys">View journeys <ArrowRight size={16} /></Link></section>}</> : null}
    <div className="rewards-section-head"><div><span>Clear by design</span><h2>Recent points activity</h2></div><Link href="/app/activity">See the ledger <ArrowRight size={17} /></Link></div><ActivityList items={rewards.activity} limit={3} unavailable={rewards.mode === "unavailable"} />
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
  const livePartners = await enrichPartnersWithGoogle(rewards.partners);
  const partners = discoveryPartners(livePartners);
  let favourites: string[] | null = null;
  let recents: RewardsViewModel["partners"][number][] = [];
  if (rewards.mode === "live") {
    try {
      const state = await getMemberDiscoveryState();
      favourites = state.favourites;
      recents = state.recents.map((item) => livePartners.find((partner) => partner.slug === item.partnerId)).filter((partner): partner is RewardsViewModel["partners"][number] => Boolean(partner)).slice(0, 6);
    } catch { /* Unknown is not an empty saved list. */ }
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
      <CatalogueRefresh />
      {eventsEnabled ? <PartnersJourneyNav active="partners" /> : null}
      <PageHead eyebrow="Local discovery" title="Find a new favourite." copy="Explore independent places, everyday offers and reasons to return." />
      {eventsEnabled ? <EventsEntryCard count={onSaleCount} /> : null}
      {rewards.catalogueAvailable === false ? <p role="status">The live catalogue is temporarily unavailable. Please try again shortly.</p> : null}
      {recents.length > 0 ? <section className="rewards-recents" aria-labelledby="recently-viewed-title"><h2 id="recently-viewed-title">Recently viewed</h2><div>{recents.map((partner) => <Link key={partner.slug} href={`/app/partner/${partner.slug}`}><strong>{partner.name}</strong><span>{partner.category}</span></Link>)}</div></section> : null}
      <DiscoveryFilters partners={partners} initialFavourites={favourites} locationDiscoveryEnabled={isLocationRadiusDiscoveryEnabled()} />
    </>
  );
}

async function RewardsPage({ rewards }: { rewards: RewardsViewModel }) {
  const enabled = isRedemptionEnabled();
  const clubEnabled = isRenterClubEnabled();
  let redemptions: MemberRedemption[] = [];
  let historyUnavailable = false;
  if (enabled) { try { redemptions = await getMemberRedemptions(); } catch { historyUnavailable = true; } }
  const open = redemptions.filter((item) => redemptionIsOpen(item.status));
  const cards = rewards.offers.slice(0, 12).map((offer) => ({ ...offer, icon: offer.type === "gift" ? Gift : CreditCard, cost: offer.pointsCost === undefined ? "0 points · Standard offer" : `${offer.pointsCost.toLocaleString("en-GB")} pts`, tone: /^#[0-9a-f]{6}$/i.test(offer.tint) ? offer.tint : "#d5e6ff" }));
  return <>
    <PageHead eyebrow="Your wallet" title="Use points for something real." copy="Every reward shows its exact points cost, restrictions and terms before you commit. Rewards are always free to use." action={<div className="rewards-mini-balance"><span>Available</span><strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.available.toLocaleString("en-GB")} pts</strong></div>} />
    {clubEnabled ? <Link className="rewards-head-link" href="/app/local-offers">Your local offer history <ArrowRight size={17} /></Link> : null}
    {open.length > 0 ? <section className="rewards-open-vouchers" aria-labelledby="open-vouchers-title"><h2 id="open-vouchers-title">Ready to use</h2>{open.map((item) => <Link key={item.id} href={`/app/vouchers/${item.id}`}><span><strong>{item.title}</strong><small>{item.partnerName} · {REDEMPTION_STATUS_LABEL[item.status]}</small></span><ArrowRight size={17} aria-hidden /></Link>)}</section> : null}
    {cards.length > 0 ? <div className="rewards-reward-grid">{cards.map((card) => { const Icon = card.icon; return <article className="rewards-reward-card" key={card.id} style={{ background: card.tone }}><Icon size={25} aria-hidden /><span>{card.cost}</span><h2>{card.title}</h2><p>{card.partnerName} · {card.description}</p><Link className="rewards-reward-card__cta" href={`/app/offer/${card.id}`}>{card.pointsCost === undefined && clubEnabled ? "Open offer" : "View details"} <ArrowRight size={15} aria-hidden /></Link></article>; })}</div> : <section className="rewards-launch-empty"><Gift size={24} /><div><strong>{rewards.mode === "unavailable" ? "Rewards are temporarily unavailable" : "No rewards are available yet"}</strong><p>{rewards.mode === "unavailable" ? "Your points remain safe. Try loading the live catalogue again shortly." : "Published local rewards and their full points cost will appear here."}</p></div><Link href="/app/discover">Explore places <ArrowRight size={16} /></Link></section>}
    {historyUnavailable ? <p className="rewards-evidence-note" role="alert">We can’t show your voucher history right now. Your vouchers are safe.</p> : redemptions.length > 0 ? <section className="rewards-redemption-history"><span className="rewards-kicker">History</span><h2>Your vouchers</h2>{redemptions.slice(0, 12).map((item) => <Link key={item.id} href={`/app/vouchers/${item.id}`}><span><strong>{item.title}</strong><small>{item.partnerName}</small></span><b>{item.pointsCost.toLocaleString("en-GB")} pts · {REDEMPTION_STATUS_LABEL[item.status]}</b></Link>)}</section> : null}
  </>;
}

function JourneysPage({ rewards }: { rewards: RewardsViewModel }) {
  return <><PageHead eyebrow="Return & unlock" title="Good habits, better local places." copy="Partner-funded journeys reward repeat visits without nudging you to overspend." /><VisitCheckInForm enabled={isVisitCheckInEnabled()} initialIdempotencyKey={randomUUID()} />{rewards.journeys.length > 0 ? <div className="rewards-journeys-grid">{rewards.journeys.map((journey) => <article className="rewards-journey-detail" key={journey.id}><div className="rewards-journey-detail__top"><span>{journey.partnerName.slice(0, 1)}</span><div><small>{journey.completed ? "Completed" : "Active journey"}</small><h2>{journey.partnerName}</h2></div><Heart size={20} /></div><p>{journey.description}</p><div className="rewards-journey-track"><i style={{ width: `${Math.min(100, (journey.visits / journey.target) * 100)}%` }} /></div><div><span>{journey.visits} of {journey.target} visits</span><strong>{journey.completionBonus.toLocaleString()} bonus pts</strong></div></article>)}</div> : <section className="rewards-launch-empty"><Repeat2 size={24} /><div><strong>{rewards.mode === "unavailable" ? "Journeys are temporarily unavailable" : "No journeys to join yet"}</strong><p>{rewards.mode === "unavailable" ? "We could not load the live journey catalogue. Try again shortly." : "Participating places will publish clear visit goals and completion bonuses here."}</p></div><Link href="/app/discover">Discover places <ArrowRight size={16} /></Link></section>}</>;
}

function RentPage() {
  return <>
    <PageHead eyebrow="Rent rewards" title="Earn points for paying rent." copy="Free for every renter. Earn 1 point for each whole £1 of verified rent, up to 1,500 points per rent month. Confirmed points are ready to spend immediately, subject to the funded pool." />
    <ol className="rent-how" aria-label="How rent rewards work">
      <li><b>1</b><span><strong>Tell us about the payment</strong>Who you paid, who paid it, the month and the amount.</span></li>
      <li><b>2</b><span><strong>Add your evidence</strong>A banking screenshot, receipt or statement.</span></li>
      <li><b>3</b><span><strong>We check the document automatically</strong>When accepted, your amount-based award is confirmed and ready to spend immediately—once per rent month.</span></li>
    </ol>
    <RentEvidencePanel />
  </>;
}

function ActivityPage({ rewards }: { rewards: RewardsViewModel }) {
  const used = Math.abs(rewards.activity.filter((item) => item.points < 0).reduce((sum, item) => sum + item.points, 0));
  return <><PageHead eyebrow="Your points" title="Nothing hidden in the balance." copy="Every earning, pending award, redemption and reversal appears here with its source and state." action={<div className="rewards-mini-balance"><span>Available</span><strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.available.toLocaleString()} pts</strong></div>} /><div className="rewards-ledger-summary"><div><span>Confirmed earned</span><strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.confirmed.toLocaleString()}</strong></div><div><span>Used</span><strong>{rewards.mode === "unavailable" ? "—" : used.toLocaleString()}</strong></div><div><span>Pending</span><strong>{rewards.mode === "unavailable" ? "—" : rewards.balance.pending.toLocaleString()}</strong></div></div><ActivityList items={rewards.activity} unavailable={rewards.mode === "unavailable"} /><section className="rewards-evidence-note"><ReceiptText size={24} /><div><h2>An auditable ledger</h2><p>Accqui never edits a points amount in place. Corrections are recorded as linked entries, so your history remains understandable.</p></div></section></>;
}

function AccountPage({ rewards }: { rewards: RewardsViewModel }) {
  return <><PageHead eyebrow="Membership" title="Your Accqui Rewards account." copy="Free to join and free to use. Your Rewards account is separate from any Accqui Careers account." /><div className="rewards-settings-list">{[
    ["Points activity", "Every earning, voucher and correction", "/app/activity"],
    ["Rent rewards", "Submit rent evidence and see your results", "/app/rent"],
    ["Your vouchers", "Rewards you have reserved or used", "/app/rewards"],
    ...(isMemberConsentFlowEnabled() ? [["Email preferences", "Optional promotional emails, separate from service messages", "/app/preferences"]] : []),
    ...(isRenterClubEnabled() ? [["Your local offers", "Activations, honoured benefits and optional declared spending", "/app/local-offers"]] : []),
    ["Privacy notice", "How we use and protect your information", "/privacy"],
    ["Terms", "The rules for points and rewards", "/terms"],
    ["Help and support", "Get help with your account or a voucher", "/support"],
  ].map(([title, copy, href]) => <Link href={href} key={title}><div><strong>{title}</strong><span>{copy}</span></div><ChevronRight size={19} aria-hidden /></Link>)}</div><RenterClubMembership rewards={rewards} /><form action="/auth/signout" method="post"><button className="rewards-signout" type="submit">Sign out</button></form>{isRewardsAccountDeletionEnabled() ? <DeleteAccountForm /> : <p className="rewards-evidence-note">To delete your Rewards account, see <Link href="/account-deletion">how account deletion works</Link> or email support@accqui.com.</p>}</>;
}

// A single partner INSIDE the customer's Partners area, so the journey
// navigation (including My tickets) belongs here too. The partner itself comes
// from the live catalogue.
async function PartnerPage({ slug, rewards }: { slug?: string; rewards: RewardsViewModel }) {
  const basePartner = rewards.partners.find((item) => item.slug === slug);
  const partner = basePartner ? (await enrichPartnersWithGoogle([basePartner]))[0] : undefined;
  if (!partner) return <><CatalogueRefresh />{isEventsSurfaceEnabled() ? <PartnersJourneyNav active="partners" /> : null}<Link className="rewards-back" href="/app/discover">← Back to discovery</Link><PageHead eyebrow="Local discovery" title="Place unavailable" copy={rewards.catalogueAvailable === false ? "The live catalogue is temporarily unavailable. Please try again shortly." : "This business is not currently published on Accqui Rewards."} /></>;
  const offers = rewards.offers.filter((offer) => offer.partnerId === partner.slug);
  const visitHours = partnerVisitHours(partner);
  return <>
    <CatalogueRefresh />
    {rewards.mode === "live" ? <PartnerRecentView partnerId={partner.slug} /> : null}
    {isEventsSurfaceEnabled() ? <PartnersJourneyNav active="partners" /> : null}
    <Link className="rewards-back" href="/app/discover">← Back to discovery</Link>
    <section className={`rewards-partner-hero${partner.officialBrand ? " has-official-logo" : ""}`} style={{ background: partner.tint }}>
      {partner.officialBrand ? <div className="rewards-official-logo">{partner.officialBrand.logoUrl ? <img src={partner.officialBrand.logoUrl} alt={`${partner.name} official logo`} /> : <strong className="rewards-partner-wordmark">{partner.name}</strong>}<small><a href={partner.officialBrand.sourceUrl} target="_blank" rel="noreferrer">Official business identity ↗</a></small></div> : null}
      <div><span>{partner.category}</span><h1>{partner.name}</h1><p>{partner.detail}</p><div><MapPin size={18} aria-hidden /> {partner.area}</div></div>
    </section>
    {visitHours ? <section className="rewards-google-place" aria-labelledby="partner-hours-title">
      <div><span>{visitHours.source === "partner" ? "Business hours" : "Google hours"}</span><h2 id="partner-hours-title">Opening hours</h2>{visitHours.openNow !== undefined ? <strong className={visitHours.openNow ? "is-open" : "is-closed"}>{visitHours.openNow ? "Open now" : "Closed now"}</strong> : null}</div>
      {visitHours.locationName ? <p>{visitHours.locationName}</p> : null}
      {visitHours.weekdayDescriptions.length ? <ul>{visitHours.weekdayDescriptions.map((day) => <li key={day}>{day}</li>)}</ul> : null}
    </section> : null}
    {partner.google ? <section className="rewards-google-place" aria-labelledby="google-place-title"><div><span>Google business details</span><h2 id="google-place-title">Plan your visit</h2></div><div className="rewards-google-place__facts">{partner.google.rating !== undefined ? <p><b>{partner.google.rating.toFixed(1)} ★</b>{partner.google.userRatingCount ? ` from ${partner.google.userRatingCount.toLocaleString("en-GB")} Google reviews` : " on Google"}</p> : null}{partner.google.primaryType ? <p><b>{partner.google.primaryType}</b>{partner.google.priceLevel ? ` · ${partner.google.priceLevel}` : ""}</p> : null}{partner.google.phone ? <a href={`tel:${partner.google.phone}`}>{partner.google.phone}</a> : null}<a href={partner.google.googleMapsUri} target="_blank" rel="noreferrer">Directions in Google Maps ↗</a>{partner.google.websiteUri ? <a href={partner.google.websiteUri} target="_blank" rel="noreferrer">Visit website ↗</a> : null}</div><div className="rewards-google-popular-times"><BarChart3 size={22} aria-hidden /><div><h3>Popular times</h3><p>See Google’s live busyness and popular-times chart for this place, when available.</p><a href={partner.google.googleMapsUri} target="_blank" rel="noreferrer">View popular times on Google Maps ↗</a></div></div>{partner.google.serviceOptions.length ? <div className="rewards-google-place__chips">{partner.google.serviceOptions.map((item) => <span key={item}>{item}</span>)}</div> : null}{partner.google.accessibilityOptions.length ? <div><h3>Accessibility</h3><ul>{partner.google.accessibilityOptions.map((item) => <li key={item}>{item}</li>)}</ul></div> : null}<small className="rewards-google-attribution">Google</small></section> : null}
    {partner.google?.reviews.length ? <section className="rewards-google-reviews" aria-labelledby="google-reviews-title"><div><span>Google reviews</span><h2 id="google-reviews-title">What visitors say</h2></div><div>{partner.google.reviews.map((review) => <blockquote key={`${review.authorUri}-${review.relativeTime}`}><div><a href={review.authorUri} target="_blank" rel="noreferrer">{review.authorName}</a><span>{review.rating.toFixed(1)} ★ · {review.relativeTime}</span></div><p>{review.text}</p>{review.googleMapsUri ? <a href={review.googleMapsUri} target="_blank" rel="noreferrer">Read on Google Maps ↗</a> : null}</blockquote>)}</div><small className="rewards-google-attribution">Reviews from Google</small></section> : null}
    <section className="rewards-partner-offers" aria-labelledby="partner-offers-title">
      <h2 id="partner-offers-title">Rewards here</h2>
      {offers.length > 0 ? offers.map((offer) => <Link key={offer.id} href={`/app/offer/${offer.id}`}><span><strong>{offer.title}</strong><small>{offer.description}</small></span><b>{offer.pointsCost !== undefined ? `${offer.pointsCost.toLocaleString("en-GB")} pts` : "0 points · Standard offer"}</b></Link>) : <p>No rewards are published here right now. Save this place to find it again.</p>}
    </section>
  </>;
}

export default async function RewardsPageRouter({ params }: Props) {
  const segments = (await params).section ?? [];
  const page = segments[0] ?? "home";
  if (page === "local-offers") {
    if (segments.length > 2) notFound();
    return segments[1] ? <RenterClubConfirmationPage redemptionId={segments[1]} /> : <RenterClubHistoryPage />;
  }
  const detailPages = ["partner", "offer", "vouchers"];
  const simplePages = ["home", "discover", "rewards", "journeys", "rent", "activity", "account"];
  if (detailPages.includes(page) ? segments.length !== 2 : !simplePages.includes(page) || segments.length > 1) notFound();
  const rewards = await getRewardsViewModel();
  if (page === "discover") return <DiscoverPage rewards={rewards} />;
  if (page === "rewards") return <RewardsPage rewards={rewards} />;
  if (page === "journeys") return <JourneysPage rewards={rewards} />;
  if (page === "rent") return <RentPage />;
  if (page === "activity") return <ActivityPage rewards={rewards} />;
  if (page === "account") return <AccountPage rewards={rewards} />;
  if (page === "partner") return <PartnerPage slug={segments[1]} rewards={rewards} />;
  if (page === "offer") return <OfferDetailPage offerId={segments[1]} rewards={rewards} />;
  if (page === "vouchers") return <VoucherPage redemptionId={segments[1]} />;
  return <HomePage rewards={rewards} won={<WonVouchers />} />;
}
