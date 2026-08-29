// Single source of truth for ALL landing copy. Every design imports from here,
// so the wording is byte-identical across every layout — only the design changes.
//
// Sprint 5 (The Listening Build) rewrite. The test for every sentence here:
// "does this make a renter feel understood?" — listening language, never
// pitch language. No dates a renter could hold against us, no capability
// claims, no startup vocabulary (see scripts/banned-lexicon.sh). The page's
// spine is the founder's claim — understanding before promises.

export const NAV = {
  brand: "Accqui",
  links: [
    { label: "Why we exist", href: "#why" },
    { label: "What's coming", href: "#product" },
    { label: "What we owe you", href: "#how" },
    // "Help build it" text link removed — the nav CTA below now carries the
    // contributor path prominently (one door, one name: Help build Accqui).
    // Careers is a real route (not an in-page anchor): the shop window at
    // /careers, which funnels into the application wizard at /join.
    { label: "Careers", href: "/careers" },
  ],
  // Returning applicants — entry to /portal via /auth/signin.
  signIn: { label: "Sign in", href: "/join#signin" },
  // Primary nav button → the Careers shop window at /careers, which lists the
  // open roles and funnels into the application wizard at /join. (The waitlist
  // still lives in the hero inline form, the closing three-door, and the
  // footer.)
  cta: { label: "Open roles", href: "/careers" },
};

export const HERO = {
  tag: "Coming · UK · 2026",
  // Headline rendered in parts so each design can style the emphasis its own way.
  // Full sentence: "Renting in Britain is broken. We're listening first."
  // Founder decision (Sprint 5 deploy review): "We're fixing it" was the
  // page's last marketing claim — the strike-through visual stays, the
  // posture under it becomes the true one.
  headline: {
    lead: "Renting in Britain is",
    strike: "broken", // shown struck-through in the original
    afterLead: "We're",
    accent: "listening first.",
  },
  standfirst:
    "For the eleven million people who rent in Britain. We're building tenant protection the slow way, right across the UK. Nothing to sell you yet. A lot to ask you.",
  // The play hero renders the waitlist capture inline (WaitlistForm compact)
  // as the primary action; ctaPrimary stays as the data contract for any
  // layout that renders a button instead.
  ctaPrimary: { label: "Join the waitlist", href: "/" },
  ctaSecondary: { label: "Share your renting story →", href: "/story" },
  // Quiet third door — rendered as hero small print, visually subordinate.
  ctaTertiary: { label: "Help build Accqui →", href: "/join" },
  // Hero stats removed (Sprint 5): they were unsourced here and duplicated,
  // sourced, in TRUST below — unsourced numbers teach readers to discount
  // the sourced ones.
};

// The founding belief — the section the whole site existed to say.
// Prose only: "fifteen minutes" is rhetoric, never a statistic, so it must
// never gain a stat block or a source line. Phrased against the situation,
// never the renter's judgement. Ends in the story door — the only honest
// next step while the answer is still being built.
export const BELIEF = {
  id: "why",
  eyebrow: "Why we exist",
  heading: "Fifteen minutes.",
  paragraphs: [
    "You'll live with this decision for years. You got about fifteen minutes to make it.",
    "A viewing shows a home at its best hour. You'll live in all the others. The noise. The neighbours. Whether anyone comes when the boiler dies. The things that decide whether a home is good tend to arrive after you've signed.",
    "We think that's the wrong way round. We're not claiming to fix it yet. We're starting by collecting what the photographs leave out, from the people who already lived it.",
  ],
  cta: { label: "Share your renting story →", href: "/story" },
};

export const MANIFESTO = {
  label: "The manifesto",
  // "considered", "fighting", "listening." are emphasised (italic).
  text: "Renting should feel like staying somewhere considered, not fighting for what's already yours. We're building the experience renters deserve. Not someday. Starting now, by listening.",
  emphases: ["considered", "fighting", "listening."],
  sign: "Accqui · est. 2026",
  // Story invitation — the testimony wall's note is plain text, so the
  // /story door renders here, as a quiet linked line under the manifesto.
  storyLine: { lead: "Got a renting story of your own?", label: "Share it →", href: "/story" },
};

export const VOICES = {
  eyebrow: "Testimony",
  heading: "For years, renters have been telling the same stories.",
  // Provenance shown under the wall — these are public-forum posts, not
  // Accqui customers, and we say so. (Avatar discs removed in Sprint 5:
  // they invented personhood the note then had to disclaim.)
  note: "Real posts from public UK forums, lightly edited for length. As London opens, these become our own community's voices, with their permission, in their words.",
  // The wall's closing question — the research instrument, as an invitation.
  question: {
    lead: "What did you only find out after you'd moved in?",
    label: "Tell us →",
    href: "/story",
  },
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
  eyebrow: "What's coming",
  heading: "What we're building, in the order renting hurts.",
  // Stages are deliberately undated: First / Next / Later / Researching.
  // Quarter-dates were on-page promises that would visibly slip — the exact
  // behaviour renters get from landlords. Direction without deadlines.
  items: [
    { num: "01", title: ["Move-in,", "documented."], scenario: "\"Proof of every wall, floor, and meter.\"", body: "A guided ten-minute walkthrough. Timestamped photos. Beautifully exported.", stage: "First" },
    { num: "02", title: ["Letters that", "work."], scenario: "\"The response that lands.\"", body: "Cited, dated, structured correspondence for deductions, repairs, disputes.", stage: "Next" },
    { num: "03", title: ["Deadlines,", "tracked."], scenario: "\"We start the clock for you.\"", body: "Every clock the rental system runs, quietly monitored.", stage: "Later" },
    { num: "04", title: ["Notice,", "understood."], scenario: "\"We check it's valid before you pack.\"", body: "When a notice arrives, we read it carefully. We check it's valid.", stage: "Later" },
    { num: "05", title: ["Your tenancy,", "remembered."], scenario: "\"Yours, across every home.\"", body: "A private record of every home you've lived in. Never sold.", stage: "Researching" },
    { num: "06", title: ["When all else", "fails."], scenario: "\"We help you escalate properly.\"", body: "The right next steps: calmly, carefully, with everything documented.", stage: "Researching" },
  ],
  footnote:
    "No dates you can hold against us. We'd rather build it right than announce it twice. The waitlist hears first.",
};

export const SHOWCASE = {
  eyebrow: "First on the roadmap",
  heading: "Ten quiet minutes that change everything.",
  body: "Move-in day is the only moment in a tenancy where you have nothing to prove and everything to capture. We've made that moment count.",
  caption: "A MOVE-IN, DOCUMENTED.",
  // Design commitments, not capability claims — the tool is unshipped.
  bullets: [
    "A guided room-by-room walkthrough",
    "Photos timestamped on arrival, never editable, by design",
    "Meter readings tied to your address",
    "Housemates contribute by code",
    "A record that's yours: export it, keep it",
  ],
};

// "What we owe you" — replaced the old "How it works" (which described, in
// the present tense, software that does not exist). These four are promises
// a sceptical renter can verify TODAY; nothing future-tense belongs here.
export const OWE = {
  eyebrow: "What we believe",
  heading: "What we owe you.",
  lede: "Not features. Not promises about next year. Four commitments you can check today.",
  items: [
    { n: "01", title: ["Truth before", "marketing."], body: "If we can't prove a claim, we delete the claim. We run that check against our own website. Words that fail it don't ship." },
    { n: "02", title: ["Tenants", "only."], body: "No landlord money. No agent money. The day that changes, stop trusting us." },
    { n: "03", title: ["Your data is", "yours."], body: "Got an account? Export or delete it yourself, anytime. The buttons are there now. No account? One email and it's done." },
    { n: "04", title: ["Real news", "only."], body: "We write when something real happens, not weekly, and never \"exciting announcements\". One reply removes you." },
  ],
};

export const TRUST = {
  heading: "The scale of what's at stake, and how little of it is ever challenged.",
  figs: [
    { value: "£5.5", unit: "bn", lbl: "in UK rental deposits sit in protected schemes. Only one per cent gets formally disputed each year.", src: "TDS · 2024" },
    { value: "814", unit: "k", lbl: "UK renters were at risk of losing their homes last winter.", src: "Shelter · 2024" },
    { value: "22", unit: "%", lbl: "of UK private rented homes fail the Decent Homes Standard, often without their tenants knowing.", src: "English Housing Survey · 2024" },
  ],
  // The sector exists and does vital work — citing Shelter's research while
  // claiming "nobody is doing anything" cost trust with exactly the most
  // engaged readers.
  allies:
    "Shelter and Citizens Advice fight the worst of it every day. We'd like renters to need that fight less often.",
};

// First person, as a renter — not a CEO. The pull-quote is the founder's own
// claim (it used to recycle the testimony wall, which skim-read as
// misattribution). surname / photoSrc / historyLines are REAL-FACTS SLOTS:
// they render only when the founder supplies them — never placeholders
// (same doctrine as src/lib/legal.ts).
// Founder-supplied, verbatim (Sprint 5 deploy review): no startup story,
// no grand vision, just facts. The superlative quote was removed by the
// founder's own call — everything else on the site became evidence-based
// and humble, and that sentence belonged to an older Accqui.
export const FOUNDER = {
  eyebrow: "From the founder",
  /** Monogram (Nojendra Ola). The placeholder card shows this centered; the
      corner badge reuses it once a real photoSrc lands. */
  initial: "NO",
  quote:
    "\"We're not promising to fix renting. We're trying to build something useful for tenants.\"",
  body: "I'm Nojendra Ola. I've rented homes in different cities and spent years hearing the same frustrations from tenants. Accqui started because I kept seeing people make decisions that would affect months or years of their lives with very little information and very little protection. If you've rented, you know things we need to know. Tell me what happened. I read every story that comes in.",
  name: "Nojendra",
  /** Real surname — renders beside the name when supplied. Never fabricate. */
  surname: "Ola",
  /** Real photograph path — the monogram renders until this exists. */
  photoSrc: "",
  /** Renting history now lives in the body, founder-supplied. */
  historyLines: [] as string[],
  role: "Founder · London",
};

// The closing arc's invitation to help build (Sprint 8C.5). Lives between the
// Founder section and the three-door CTA — a first-class contributor moment,
// equal in weight to the waitlist. Founder-supplied copy, verbatim.
export const BUILD = {
  eyebrow: "Help build Accqui",
  heading: "Some of this still needs building. Maybe by you.",
  body: [
    "We're building Accqui carefully, one problem at a time.",
    "We're short of people who notice the small print. The people who ask why something works that way, and whether it could work better.",
    "Researchers. Designers. Engineers. Writers. Students. People who care about renters.",
    "You don't need to have done this before.",
    "You need to believe the problem is real.",
    "If you've ever looked at renting and thought, “surely this could be better than this,” we'd like to hear from you.",
  ],
  cta: { label: "Help build Accqui →", href: "/join" },
};

// The closing CTA is now a genuine three-door fork — equal weight, no
// "instead", no footnote. Door 1 keeps the inline waitlist capture.
export const CTA = {
  doorsHeading: "Three ways in. No wrong one.",
  doors: {
    waitlist: {
      title: "Join the waitlist",
      who: "For renters.",
      line: "Be first to hear when Accqui opens in your city.",
    },
    story: {
      title: "Share your renting story",
      who: "For people who've lived it.",
      line: "Tell us what a viewing hides: what you only found out after you'd moved in.",
      href: "/story",
      cta: "Share your renting story →",
    },
    build: {
      title: "Help build Accqui",
      who: "For people who want to help create something better.",
      line: "Researchers. Designers. Engineers. Writers. Students. The careful and the curious.",
      href: "/join",
      cta: "Help build Accqui →",
    },
  },
  // The non-London dead end, turned into participation (sits under door 1).
  cityLine:
    "We're opening city by city across the UK. Telling us where you rent is how we choose where next.",
};

export const FOOTER = {
  brand: "Accqui",
  blurb: "A calmer, clearer way to rent. Built for tenants, made in London, designed with care.",
  columns: [
    {
      heading: "The plan",
      links: [
        { label: "Why we exist", href: "#why" },
        { label: "What's coming", href: "#product" },
        { label: "What we owe you", href: "#how" },
        { label: "What we heard", href: "/heard" },
      ],
    },
    {
      heading: "Ways in",
      // Mirrors the three doors: waitlist · story · build. "Beta programme"
      // removed — beta folds into the waitlist (the /beta page stays live).
      links: [
        { label: "Join the waitlist", href: "/" },
        { label: "Share your story", href: "/story" },
        // Careers now has a dedicated shop-window page (/careers) that lists
        // open roles and funnels into /join. Point here rather than straight
        // at the application wizard.
        { label: "Careers", href: "/careers" },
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
  bottomLeft: "© 2026 Accqui · London · A drafting tool, not legal advice",
  bottomRight: "hello@accqui.com",
};
