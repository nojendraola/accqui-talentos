// Single source of truth for ALL landing copy. Every design imports from here,
// so the wording is byte-identical across every layout — only the design changes.
// (Extracted verbatim from the original Mission landing.)

export const NAV = {
  brand: "accqui",
  links: [
    { label: "Manifesto", href: "#philosophy" },
    { label: "Tools", href: "#product" },
    { label: "How", href: "#how" },
    { label: "Help build it", href: "/join" },
  ],
  // Returning applicants — entry to /portal via /auth/signin.
  signIn: { label: "Sign in", href: "/auth/signin" },
  // Primary door: the waitlist capture in the closing CTA (section id="join").
  cta: { label: "Join the waitlist", href: "#join" },
};

export const HERO = {
  tag: "Coming · Leeds · 2026",
  // Headline rendered in parts so each design can style the emphasis its own way.
  // Full sentence: "Renting in Britain is broken. We're fixing it."
  headline: {
    lead: "Renting in Britain is",
    strike: "broken", // shown struck-through in the original
    afterLead: "We're",
    accent: "fixing it.",
  },
  standfirst:
    "A movement, a method, and a tool — for the eleven million UK tenants who deserve better than they've been given. Calm in the face of chaos. Receipts for everything. Dignity, restored.",
  // The play hero renders the waitlist capture inline (WaitlistForm compact)
  // as the primary action; ctaPrimary stays as the data contract for any
  // layout that renders a button instead.
  ctaPrimary: { label: "Join the waitlist", href: "#join" },
  ctaSecondary: { label: "Share your renting story →", href: "/story" },
  // Quiet third door — rendered as hero small print, visually subordinate.
  ctaTertiary: { label: "Help build Accqui →", href: "/join" },
  stats: [
    { value: "11M", label: "UK tenants" },
    { value: "£5.5bn", label: "in deposits" },
    { value: "1%", label: "ever disputed" },
  ],
};

export const MANIFESTO = {
  label: "The manifesto",
  // "considered", "fighting", "Now." are emphasised (italic) in the original.
  text: "Renting should feel like staying somewhere considered — not fighting for what's already yours. We're building the experience renters deserve. Not in five years. Now.",
  emphases: ["considered", "fighting", "Now."],
  sign: "— Accqui · est. 2026 · Leeds",
  // Story invitation — the testimony wall's note is plain text, so the
  // /story door renders here, as a quiet linked line under the manifesto.
  storyLine: { lead: "Got a renting story of your own?", label: "Share it →", href: "/story" },
};

export const VOICES = {
  eyebrow: "Testimony",
  heading: "For years, renters have been telling the same stories.",
  // Provenance shown under the wall — these are public-forum posts, not
  // Accqui customers, and we say so.
  note: "Real posts from public UK forums, lightly edited for length. The faces are illustrations, not the posters. As Leeds opens, these become our own community's voices.",
  items: [
    { marker: "Boiler · Mumsnet", quote: "\"Boiler's been broken three weeks. They said wear a jumper.\"", src: "UK tenant · 2024" },
    { marker: "Deposit · Reddit", quote: "\"£600 for professional cleaning. The flat was already clean.\"", src: "UK tenant · 2025" },
    { marker: "Repairs · MSE", quote: "\"Asked for repairs. Got an eviction notice the next week.\"", src: "UK tenant · 2024" },
    { marker: "Mould · Mumsnet", quote: "\"Mould everywhere. They said it was because I dry clothes inside.\"", src: "UK tenant · 2024" },
    { marker: "Referencing · Trustpilot", quote: "\"Failed referencing. Nobody will explain why. Deposit's gone.\"", src: "UK tenant · 2025" },
    { marker: "Silence · Reddit", quote: "\"The agent stopped replying. I don't know what to do.\"", src: "UK tenant · 2025" },
  ],
};

export const FEATURES = {
  eyebrow: "The toolkit",
  heading: "Six tools. One whole tenancy.",
  items: [
    { num: "01", title: ["Move-in,", "documented."], scenario: "\"Proof of every wall, floor, and meter.\"", body: "A guided ten-minute walkthrough. Timestamped photos. Beautifully exported.", stage: "Launching 2026 · Free" },
    { num: "02", title: ["Letters that", "work."], scenario: "\"The response that lands.\"", body: "Cited, dated, structured correspondence for deductions, repairs, disputes.", stage: "Summer 2026" },
    { num: "03", title: ["Deadlines,", "tracked."], scenario: "\"We start the clock for you.\"", body: "Every clock the rental system runs — quietly monitored.", stage: "Autumn 2026" },
    { num: "04", title: ["Notice,", "understood."], scenario: "\"We check it's valid before you pack.\"", body: "When a notice arrives, we read it carefully. We check it's valid.", stage: "Late 2026" },
    { num: "05", title: ["Your tenancy,", "remembered."], scenario: "\"Yours, across every home.\"", body: "A private record of every home you've lived in. Never sold.", stage: "2027" },
    { num: "06", title: ["When all else", "fails."], scenario: "\"We help you escalate properly.\"", body: "The right next steps — calmly, carefully, with everything documented.", stage: "2027" },
  ],
};

export const SHOWCASE = {
  eyebrow: "First tool · launching 2026",
  heading: "Ten quiet minutes that change everything.",
  body: "Move-in day is the only moment in a tenancy where you have nothing to prove and everything to capture. We've made that moment count.",
  caption: "A MOVE-IN, DOCUMENTED.",
  bullets: [
    "Guided room-by-room walkthrough",
    "Photos timestamped and locked against editing",
    "Meter readings against your address",
    "Housemates contribute by code",
    "Delivered as a beautifully composed record",
  ],
};

export const HOW = {
  eyebrow: "How it works",
  heading: "Considered, in every detail.",
  lede: "No subscriptions. No paywalls. No clutter. Open Accqui when you need it — leave it when you don't. Like a beautifully made tool, sitting quietly on a shelf, ready.",
  steps: [
    { n: "01", title: ["Begin with", "your home."], body: "Enter your address. Choose your moment — a viewing, a move-in, a dispute." },
    { n: "02", title: ["We do the", "careful work."], body: "Drafting, capturing, tracking — we handle the precision while you stay in the moment." },
    { n: "03", title: ["You stay", "informed."], body: "A single gentle email when something needs your attention. No anxiety." },
    { n: "04", title: ["We help you", "move forward."], body: "If a landlord ignores you, we walk you through the next right step." },
  ],
};

export const TRUST = {
  heading: "The scale of what's at stake — and the absence of anyone doing anything about it.",
  figs: [
    { value: "£5.5", unit: "bn", lbl: "in UK rental deposits sit in protected schemes. Only one per cent gets formally disputed each year.", src: "TDS · 2024" },
    { value: "814", unit: "k", lbl: "UK renters were at risk of losing their homes last winter.", src: "Shelter · 2024" },
    { value: "22", unit: "%", lbl: "of UK private rented homes fail the Decent Homes Standard, often without their tenants knowing.", src: "English Housing Survey · 2024" },
  ],
};

export const FOUNDER = {
  eyebrow: "From the founder",
  initial: "O",
  quote: "\"They said wear a jumper. £600 for cleaning. Asked for repairs — got an eviction notice the next week.\"",
  body: "These are the stories I read every day — and versions of them I've lived myself. Accqui exists because UK renters deserve the calm, considered tools every other industry takes for granted. We're not promising to fix renting — only to give you the most carefully-made set of instruments any tenant in this country has ever had.",
  name: "Ola",
  role: "Founder · Leeds",
};

export const CTA = {
  heading: ["Renting,", "on the record."],
  body: "Join the early access list. We'll write to you the moment Accqui opens in your city.",
  // Quiet line under the waitlist form — the build-the-team door.
  build: { lead: "Want to help build it instead?", label: "Join the team →", href: "/join" },
};

export const FOOTER = {
  brand: "Accqui",
  blurb: "A calmer, clearer way to rent. Built for tenants, made in Leeds, designed with care.",
  columns: [
    {
      heading: "The tools",
      links: [
        { label: "Features", href: "#product" },
        { label: "How it works", href: "#how" },
        { label: "Early access", href: "#join" },
      ],
    },
    {
      heading: "Join us",
      // Mirrors the three doors: waitlist · story · build. "Beta programme"
      // removed — beta folds into the waitlist (the /beta page stays live).
      links: [
        { label: "Join the waitlist", href: "#join" },
        { label: "Share your story", href: "/story" },
        { label: "Help build Accqui", href: "/join" },
        { label: "Community", href: "/community" },
        { label: "Feature requests", href: "/feedback" },
        { label: "Application portal", href: "/portal" },
      ],
    },
    {
      heading: "Company",
      links: [
        { label: "Contact", href: "mailto:hello@accqui.com" },
        // Group 8 fix (audit N8): "Press" with href="#" removed — it was
        // a void placeholder that scrolled to page top on click. No /press
        // route exists. Re-add this entry if/when a real press page ships.
        { label: "Privacy", href: "/privacy" },
        { label: "Terms", href: "/terms" },
      ],
    },
  ],
  bottomLeft: "© 2026 Accqui · Leeds · A drafting tool, not legal advice",
  bottomRight: "hello@accqui.com",
};
