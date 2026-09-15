import type { Metadata } from "next";
import { PartnerLocations } from "@/components/rewards/PartnerLocations";
import { notFound } from "next/navigation";
import { PartnerAccessStatus } from "@/components/rewards/PartnerAccessStatus";
import { PartnerCodeDemo } from "@/components/rewards/PartnerCodeDemo";

type Props = { params: Promise<{ section?: string[] }>; searchParams: Promise<{ partner?: string | string[]; offset?: string | string[] }> };

const sections: Record<string, { title: string; copy: string }> = {
  overview: { title: "Good afternoon, Green Room.", copy: "Here’s how your Accqui offer and return journey are performing." },
  offers: { title: "Offers", copy: "Control the customer benefit, restrictions, availability and redemption limits." },
  journeys: { title: "Return journeys", copy: "Give a first-time visitor a clear, funded reason to come back." },
  customers: { title: "Customer insights", copy: "Understand aggregate visits and returns without exposing private member identities." },
  locations: { title: "Locations", copy: "Manage branches, opening details and whether each location appears in discovery." },
  team: { title: "Team access", copy: "Give staff only the access needed to validate visits and rewards." },
  settlement: { title: "Funding & settlement", copy: "See campaign reservations, redemptions and the limits protecting your budget." },
  support: { title: "Partner support", copy: "Get help with staff access, offers, validation and campaign design." },
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const key = (await params).section?.[0] ?? "overview";
  return { title: key === "overview" ? "Partner access" : sections[key]?.title ?? "Partner portal" };
}

function Metrics() {
  return <div className="partner-metrics"><article><span>Verified visits</span><strong>124</strong><small>+18% vs last month</small></article><article><span>Return visits</span><strong>38</strong><small>31% return rate</small></article><article><span>Rewards used</span><strong>27</strong><small>22% of verified visits</small></article><article><span>Fund remaining</span><strong>£186</strong><small>of £300 launch budget</small></article></div>;
}

function Overview() {
  return <><span className="portal-kicker">Partner overview · Staging preview</span><h1>{sections.overview.title}</h1><p className="partner-portal__lede">{sections.overview.copy}</p><Metrics /><div className="partner-panel-grid"><section className="partner-panel"><span className="portal-kicker">Active journey</span><h2>Return twice in 30 days</h2><p>Members unlock a free side on their second verified visit.</p><div className="partner-panel-list"><div><span>Members participating</span><strong>64</strong></div><div><span>Completed</span><strong>19</strong></div><div><span>Points reserved</span><strong>22,500</strong></div></div></section><section className="partner-panel"><span className="portal-kicker">Live offer</span><h2>20% off first order</h2><p>Monday–Thursday · maximum saving £8 · one use per member.</p><div className="partner-panel-list"><div><span>Views</span><strong>482</strong></div><div><span>Reservations</span><strong>41</strong></div><div><span>Validated</span><strong>27</strong></div></div></section></div></>;
}

function GenericSection({ section }: { section: string }) {
  const info = sections[section] ?? sections.overview;
  return <><span className="portal-kicker">Partner workspace · Staging preview</span><h1>{info.title}</h1><p className="partner-portal__lede">{info.copy}</p><div className="partner-panel-grid"><section className="partner-panel"><span className="portal-kicker">Current state</span><h2>{section === "offers" ? "20% off first order" : section === "journeys" ? "Return twice in 30 days" : section === "locations" ? "Clarendon Park" : section === "team" ? "4 active staff" : "Ready for staging connection"}</h2><p>This workspace is screen-complete. Mutations stay disabled until tenant claims and the Rewards API are connected.</p><div className="partner-panel-list"><div><span>Status</span><strong>Active preview</strong></div><div><span>Last updated</span><strong>Today, 10:42</strong></div><div><span>Owner</span><strong>Green Room Kitchen</strong></div></div></section><section className="partner-panel"><span className="portal-kicker">Launch control</span><h2>No silent financial actions</h2><p>Offer publication, campaign funding and settlement remain server-authorised, idempotent and auditable.</p></section></div></>;
}

export default async function PartnerPortalPage({ params, searchParams }: Props) {
  const segments = (await params).section;
  const section = segments?.[0] ?? "overview";
  if ((segments?.length ?? 0) > 1 || (!Object.hasOwn(sections, section) && section !== "validate")) notFound();
  if (!(process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true")) {
    if (section === "locations") {
      const query = await searchParams;
      return <PartnerLocations partner={typeof query.partner === "string" ? query.partner : query.partner ? "invalid" : undefined} offset={typeof query.offset === "string" ? query.offset : query.offset ? "invalid" : undefined} />;
    }
    return <PartnerAccessStatus title={section === "overview" ? "Your partner workspace" : section === "validate" ? "Validate reward" : sections[section].title} />;
  }
  if (section === "validate") return <><span className="portal-kicker">Partner workspace · Staging preview</span><h1>Validate reward</h1><p className="partner-portal__lede">A fast staff flow with no point-of-sale integration required.</p><PartnerCodeDemo /></>;
  if (section === "overview") return <Overview />;
  return <GenericSection section={section} />;
}
