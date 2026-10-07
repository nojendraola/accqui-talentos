"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { AddressLookup } from "@/components/address/AddressLookup";
import { ReviewPhotoUploader } from "@/components/waitlist/ReviewPhotoUploader";
import { WrappedShareButton } from "@/components/waitlist/WrappedShareButton";
import { submitRentingReview } from "@/app/review-actions";
import { UK_UNIVERSITIES } from "@/lib/constants/universities";

// One-question-per-screen renting-review flow — the gamified build, shortened.
//
// Screens (8; 2/3 conditional on "who"):
//   0 frustration · 1 who · 2 landlord · 3 agent ·
//   4 place + neighbourhood · 5 wrap-up (title, score, quick taps) ·
//   6 confirm (name + email + consent) · 7 success (Wrapped).
//
// Screens 0–5 are the review itself and are the only ones the progress bar
// counts: the bar reads "Review complete ✓" the moment those are done, so it
// never stalls mid-nineties while the user finishes the light confirmation
// coda (screen 6). property+area and overall+lightning+student were merged so
// the flow feels like a handful of steps, not a survey.
//
// The delight mechanics kept: red/green flag chips per dimension, tap-to-fill
// suggestion chips, a completion progress bar, and honest live reactions (real
// stats from /api/review-stats, shown only once a meaningful sample exists).
// Voice is witty-warm, and it flexes to warm on the heavy answers (eviction,
// safety) — no jokes there.

type Who = "landlord" | "both" | "agent";
type YesNo = "" | "yes" | "no";
type Entity = { name: string; rating: number; text: string; flags: string[] };

type ReviewPayload = {
  frustration: string;
  reviewingWho: Who;
  landlord: Entity | null;
  agent: Entity | null;
  property: {
    address: string;
    postcode: string;
    area: string;
    rating: number;
    text: string;
    flags: string[];
  };
  area: { name: string; rating: number; text: string; flags: string[] };
  overall: { title: string; rating: number };
  stayLength: string;
  rentAmount: string;
  rentAgain: string;
  depositReturned: string;
  isStudent: boolean;
  university: string | null;
  name: string;
  email: string;
  consentGiveaway: boolean;
  consentPublic: boolean;
  draftId: string | null;
};

type Stats = {
  ready: boolean;
  total: number;
  frustration?: Record<string, number>;
  depositReturned?: Record<string, number>;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 8 screens (0..7). 0..5 are the review and drive the progress bar; FINAL (6)
// is the confirmation coda shown at 100%; SUCCESS (7) is the Wrapped screen.
const TOTAL = 8;
const FINAL = 6;
const SUCCESS = 7;

const FRUSTRATIONS = [
  { em: "💸", label: "Deposit issues", key: "deposit" },
  { em: "🔧", label: "Repairs and maintenance", key: "repairs" },
  { em: "🍄", label: "Damp and mould", key: "mould" },
  { em: "📈", label: "Rent going up", key: "rent" },
  { em: "📦", label: "Asked to leave", key: "evict" },
  { em: "🤐", label: "Poor communication", key: "comms" },
  { em: "🏚️", label: "Property condition", key: "condition" },
  { em: "🔊", label: "Neighbours and noise", key: "noise" },
  { em: "🛡️", label: "Safety and security", key: "safety" },
  { em: "✨", label: "No major issues", key: "none" },
  { em: "💬", label: "Something else", key: "other" },
] as const;

// warm = no joke, no stat (the heavy ones). good = a positive answer.
const REACTIONS: Record<string, { t: string; warm?: boolean; good?: boolean }> = {
  deposit: { t: "The deposit dance." },
  repairs: { t: "Repairs limbo. Far too common." },
  mould: { t: "Damp and mould. Grim, and grimly common." },
  rent: { t: "The rent creep. Everyone's feeling it." },
  evict: { t: "That's a hard one. Your review will warn the next person.", warm: true },
  comms: { t: "Being left on read." },
  condition: { t: "The state of some places. Let's put it on the record." },
  noise: { t: "Noisy neighbours can wreck a home." },
  safety: { t: "That really matters. Thank you for flagging it.", warm: true },
  none: { t: "Love that. The good ones deserve credit too.", good: true },
  other: { t: "Got it. Tell us more as you go." },
};

const WHO_OPTIONS: { em: string; label: string; value: Who }[] = [
  { em: "🧑", label: "My landlord", value: "landlord" },
  { em: "🤝", label: "Landlord and letting agent", value: "both" },
  { em: "🏢", label: "Letting agent only", value: "agent" },
];

const FLAGS = {
  landlord: {
    green: ["Fixed things fast", "Fair on deposit", "Easy to reach", "Respected my space"],
    red: ["Ghosted me", "Kept my deposit", "Ignored repairs", "Surprise charges"],
  },
  agent: {
    green: ["Actually helpful", "Clear on fees", "Quick to respond", "Smooth move-in"],
    red: ["Endless fees", "Never replied", "Pushy on renewals", "Passed the buck"],
  },
  property: {
    green: ["Warm and dry", "As advertised", "Good storage", "Quiet"],
    red: ["Damp or mould", "Cold and draughty", "Not as advertised", "Dodgy appliances"],
  },
  area: {
    green: ["Feels safe", "Great transport", "Good shops and food", "Green space"],
    red: ["Noisy", "Unsafe at night", "Parking nightmare", "Far from everything"],
  },
} as const;

// Every red flag, as a plain string[] (the `as const` unions above reject a
// bare-string .includes()). Used to pick a "top flag" and score the persona.
const ALL_RED: string[] = [
  ...FLAGS.landlord.red,
  ...FLAGS.agent.red,
  ...FLAGS.property.red,
  ...FLAGS.area.red,
];

const SUGG = {
  landlord: ["Slow with repairs", "Hard to get hold of", "Kept part of my deposit", "Actually really fair", "Returned my deposit in full", "Entered without notice"],
  agent: ["Endless admin fees", "Never returned calls", "Smooth, easy move-in", "Blamed the landlord", "Genuinely helpful", "Slow to return the deposit"],
  property: ["Damp appeared later", "Freezing in winter", "Noisy pipes", "Great natural light", "Tiny once furnished", "Bills higher than expected"],
  area: ["Quiet at night", "Parking is a nightmare", "Brilliant for transport", "Gets rowdy at weekends", "Great local food", "Feels safe walking home"],
  title: ["Lovely flat, slow landlord", "Great value, tricky agent", "Would live here again", "Nice place, avoid the agency", "Good first flat, damp issues"],
} as const;

const STAY_OPTS = ["Under 6 months", "6 to 12 months", "1 to 2 years", "2+ years"];
const AGAIN_OPTS = ["Yes", "Maybe", "No"];
const DEPOSIT_OPTS = ["Yes", "Partly", "No", "Not applicable"];
const RENT_OPTS = [
  "Under £500",
  "£500 to £750",
  "£750 to £1,000",
  "£1,000 to £1,500",
  "£1,500+",
  "Prefer not to say",
];

const OVERALL_LABELS = ["", "Rough", "Not great", "Mixed", "Mostly ok", "Great"];
const CONFETTI_COLORS = ["#2d5bff", "#4f74ff", "#c6f24e", "#ff4d6d", "#f5a623"];

type Confetti = { id: number; left: string; bg: string; delay: string; size: string };

function appendText(current: string, add: string): string {
  const c = current.trim();
  if (c.toLowerCase().includes(add.toLowerCase())) return current;
  return c ? `${c.replace(/[.\s]*$/, "")}. ${add}` : add;
}

function Stars({
  value,
  onChange,
  big = false,
  name,
}: {
  value: number;
  onChange: (v: number) => void;
  big?: boolean;
  name: string;
}) {
  return (
    <div className={big ? "stars big" : "stars"} role="radiogroup" aria-label={`${name} rating`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={n <= value ? "star on" : "star"}
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? "s" : ""}`}
          onClick={() => onChange(n)}
        >
          ★
        </button>
      ))}
    </div>
  );
}

function FlagPicker({
  sets,
  value,
  onToggle,
}: {
  sets: { green: readonly string[]; red: readonly string[] };
  value: string[];
  onToggle: (flag: string) => void;
}) {
  const render = (list: readonly string[], tone: "g" | "r") =>
    list.map((f) => (
      <button
        key={f}
        type="button"
        className={`flag ${tone}${value.includes(f) ? " on" : ""}`}
        aria-pressed={value.includes(f)}
        onClick={() => onToggle(f)}
      >
        <span className="d" aria-hidden="true" /> {f}
      </button>
    ));
  return (
    <div className="flags">
      <div className="flagrow">{render(sets.green, "g")}</div>
      <div className="flagrow">{render(sets.red, "r")}</div>
    </div>
  );
}

function Suggs({ items, onPick }: { items: readonly string[]; onPick: (t: string) => void }) {
  return (
    <>
      <div className="sugg-lbl">Quick add — tap to drop it in, then tweak</div>
      <div className="suggs">
        {items.map((s) => (
          <button key={s} type="button" className="sugg" onClick={() => onPick(s)}>
            {s}
          </button>
        ))}
      </div>
    </>
  );
}

export function ReviewFlow() {
  const [step, setStep] = useState(0);
  const [activated, setActivated] = useState(0);
  const [exiting, setExiting] = useState<number | null>(null);
  const reduced = useReducedMotion() ?? false;

  const [frustration, setFrustration] = useState("");
  const [reaction, setReaction] = useState<{ text: string; tone: string } | null>(null);
  const [who, setWho] = useState<Who | "">("");
  const [landlord, setLandlord] = useState<Entity>({ name: "", rating: 0, text: "", flags: [] });
  const [agent, setAgent] = useState<Entity>({ name: "", rating: 0, text: "", flags: [] });
  const [property, setProperty] = useState({
    address: "",
    postcode: "",
    area: "",
    rating: 0,
    text: "",
    flags: [] as string[],
  });
  const [area, setArea] = useState({ name: "", rating: 0, text: "", flags: [] as string[] });
  // The area note is optional; keep it behind a link so the merged place
  // screen stays short unless someone actually wants to write one.
  const [areaNoteOpen, setAreaNoteOpen] = useState(false);
  const [overall, setOverall] = useState({ title: "", rating: 0 });
  const [stayLength, setStayLength] = useState("");
  const [rentAmount, setRentAmount] = useState("");
  const [rentAgain, setRentAgain] = useState("");
  const [depositReturned, setDepositReturned] = useState("");
  const [student, setStudent] = useState<YesNo>("");
  const [university, setUniversity] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consentWaitlist, setConsentWaitlist] = useState(false);
  const [consentPublic, setConsentPublic] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confetti, setConfetti] = useState<Confetti[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const transitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confettiTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Lazily-minted id tying optional photos to this submission. Created in a
  // handler (never during render), so no purity/ref-in-render violations.
  const draftIdRef = useRef<string | null>(null);
  function getDraftId(): string {
    if (!draftIdRef.current) draftIdRef.current = crypto.randomUUID();
    return draftIdRef.current;
  }

  useEffect(() => {
    let alive = true;
    fetch("/api/review-stats", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d) setStats(d as Stats);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (transitionTimer.current) clearTimeout(transitionTimer.current);
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
      if (confettiTimer.current) clearTimeout(confettiTimer.current);
    },
    [],
  );

  const isVisible = (i: number) => {
    if (i === 2) return who !== "agent";
    if (i === 3) return who !== "landlord";
    return true;
  };
  const order: number[] = [];
  for (let i = 0; i < TOTAL; i++) if (isVisible(i)) order.push(i);

  const pos = order.indexOf(step);
  // Progress reflects the review screens only (0..FINAL-1). The last review
  // screen tops out just under 100% and the confirmation coda (FINAL) reads a
  // full "Review complete ✓" — so the bar signals done when the actual
  // questions are done, not when the very last keystroke lands.
  const substantive = order.filter((s) => s < FINAL);
  const subPos = substantive.indexOf(step);
  const reviewDone = step >= FINAL;
  const width = reviewDone
    ? 100
    : substantive.length
      ? Math.min(Math.round(((subPos + 1) / (substantive.length + 1)) * 100), 99)
      : 8;
  const backVisible = pos > 0 && step < SUCCESS;
  const progressLabel =
    step >= SUCCESS ? "Review submitted" : reviewDone ? "Review complete ✓" : `${width}% complete`;

  function transitionTo(target: number, dir: "fwd" | "back") {
    if (target === step) return;
    if (transitionTimer.current) clearTimeout(transitionTimer.current);
    // Cancel any queued auto-advance so manual Back/Next can't be overridden
    // by a stale timer teleporting the user forward.
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    const from = step;
    setStep(target);
    setActivated(-1);
    setExiting(dir !== "back" ? from : null);
    const delay = reduced ? 0 : 150;
    transitionTimer.current = setTimeout(() => {
      setExiting(null);
      setActivated(target);
      bodyRef.current?.scrollIntoView({ block: "nearest" });
    }, delay);
  }
  function goNext() {
    const p = order.indexOf(step);
    if (p < order.length - 1) transitionTo(order[p + 1], "fwd");
  }
  function goPrev() {
    const p = order.indexOf(step);
    if (p > 0) transitionTo(order[p - 1], "back");
  }
  function scheduleAdvance(fn: () => void) {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    advanceTimer.current = setTimeout(fn, reduced ? 0 : 1150);
  }

  function pctForFrustration(label: string): number | null {
    if (!stats?.ready || !stats.frustration) return null;
    const count = stats.frustration[label] ?? 0;
    if (!count || !stats.total) return null;
    return Math.round((count / stats.total) * 100);
  }

  function selectFrustration(item: (typeof FRUSTRATIONS)[number]) {
    setFrustration(item.label);
    const r = REACTIONS[item.key] ?? { t: "Noted." };
    let text = r.t;
    if (!r.warm && !r.good && item.key !== "other") {
      const pct = pctForFrustration(item.label);
      if (pct !== null) text = `${r.t} You and ${pct}% of renters said the same.`;
    }
    setReaction({ text, tone: r.warm ? "warm" : r.good ? "good" : "" });
    scheduleAdvance(() => {
      transitionTo(1, "fwd");
      setReaction(null);
    });
  }
  function selectWho(value: Who) {
    setWho(value);
    scheduleAdvance(() => transitionTo(value === "agent" ? 3 : 2, "fwd"));
  }

  function toggleFlag<T extends { flags: string[] }>(
    setter: (fn: (prev: T) => T) => void,
    flag: string,
  ) {
    setter((prev) => ({
      ...prev,
      flags: prev.flags.includes(flag)
        ? prev.flags.filter((f) => f !== flag)
        : [...prev.flags, flag],
    }));
  }

  function onAddressSelect(a: { full: string; postcode: string; area: string }) {
    setProperty((p) => ({ ...p, address: a.full, postcode: a.postcode, area: a.area }));
    setArea((ar) => (ar.name ? ar : { ...ar, name: a.area }));
  }

  // Deposit reaction on the quick-taps block — warm, with a real fraction when
  // we have the sample for it, no invented number otherwise.
  function depositReaction(): string | null {
    if (depositReturned !== "No" && depositReturned !== "Partly") return null;
    const d = stats?.depositReturned;
    if (stats?.ready && d) {
      const notFull = (d["No"] ?? 0) + (d["Partly"] ?? 0);
      // Denominator = renters who actually answered (Yes/No/Partly), matching
      // the admin dashboard — exclude "Not applicable" and legacy null rows. No
      // floor: only show a number the data supports.
      const answered = notFull + (d["Yes"] ?? 0);
      if (answered > 0 && notFull > 0) {
        const outOf10 = Math.round((notFull / answered) * 10);
        if (outOf10 >= 1) {
          return `That stings. Roughly ${outOf10} in 10 renters here didn't get it all back either.`;
        }
      }
    }
    return "That stings, and it's far too common. This is exactly what we're building to fix.";
  }

  function fireConfetti() {
    const pieces: Confetti[] = Array.from({ length: 28 }, (_, i) => ({
      id: i,
      left: `${8 + Math.random() * 84}%`,
      bg: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      delay: `${Math.random() * 0.35}s`,
      size: `${5 + Math.random() * 6}px`,
    }));
    setConfetti(pieces);
    if (confettiTimer.current) clearTimeout(confettiTimer.current);
    confettiTimer.current = setTimeout(() => setConfetti([]), 2400);
  }

  async function handleSubmit() {
    if (submitting) return;
    setError("");
    setSubmitting(true);
    const payload: ReviewPayload = {
      frustration,
      reviewingWho: (who || "landlord") as Who,
      landlord:
        who === "agent"
          ? null
          : { name: landlord.name.trim(), rating: landlord.rating, text: landlord.text.trim(), flags: landlord.flags },
      agent:
        who === "landlord"
          ? null
          : { name: agent.name.trim(), rating: agent.rating, text: agent.text.trim(), flags: agent.flags },
      property: {
        address: property.address,
        postcode: property.postcode,
        area: property.area,
        rating: property.rating,
        text: property.text.trim(),
        flags: property.flags,
      },
      area: { name: area.name.trim(), rating: area.rating, text: area.text.trim(), flags: area.flags },
      overall: { title: overall.title.trim(), rating: overall.rating },
      stayLength,
      rentAmount,
      rentAgain,
      depositReturned,
      isStudent: student === "yes",
      university: student === "yes" ? university.trim() || null : null,
      name: name.trim(),
      email: email.trim(),
      // Compatibility: the database column retains its historical name while
      // the live product uses this permission for the renter waitlist only.
      consentGiveaway: consentWaitlist,
      consentPublic,
      draftId: draftIdRef.current,
    };
    try {
      const res = await submitRentingReview(payload);
      if (res?.ok) {
        transitionTo(SUCCESS, "fwd");
        if (!reduced) fireConfetti();
      } else {
        setError("Something went wrong saving your review. Please try again.");
      }
    } catch {
      setError("Something went wrong saving your review. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const screenClass = (i: number) =>
    "screen" + (i === activated ? " active" : "") + (i === exiting ? " exit" : "");
  const screenProps = (i: number) => ({
    className: screenClass(i),
    inert: activated === i ? undefined : true,
  });

  // Per-screen gates. Free-text stays required only where it is the whole point
  // of the question (the "what should the next tenant know" fields); the area
  // note and the student question are optional so a merged screen never feels
  // like a wall of required inputs.
  const vLandlord = landlord.name.trim() !== "" && landlord.rating > 0 && landlord.text.trim() !== "";
  const vAgent = agent.name.trim() !== "" && agent.rating > 0 && agent.text.trim() !== "";
  const vProperty = property.address !== "" && property.rating > 0 && property.text.trim() !== "";
  const vArea = area.name.trim() !== "" && area.rating > 0;
  const vPlace = vProperty && vArea; // screen 4 (place + neighbourhood)
  const vOverall = overall.title.trim() !== "" && overall.rating > 0;
  const vQuick = stayLength !== "" && rentAmount !== "" && rentAgain !== "" && depositReturned !== "";
  const vWrap = vOverall && vQuick; // screen 5 (title + score + quick taps)
  const vName = name.trim() !== "";
  const vEmail = EMAIL_RE.test(email.trim());
  const vConsent = consentWaitlist && consentPublic;
  const vConfirm = vName && vEmail && vConsent; // screen 6 (confirmation coda)

  // Wrapped: a light, derived personality + the top flag chosen.
  // Only count flags for entities actually being submitted (handleSubmit nulls
  // landlord when who==='agent' and agent when who==='landlord'), so the Wrapped
  // top-flag / persona never reflect a section that was dropped by a who change.
  const allFlags = [
    ...property.flags,
    ...area.flags,
    ...(who === "agent" ? [] : landlord.flags),
    ...(who === "landlord" ? [] : agent.flags),
  ];
  const topFlag = allFlags.find((f) => ALL_RED.includes(f)) ?? allFlags[0] ?? null;

  function persona(): { name: string; blurb: string } {
    const depositBad = depositReturned === "No" || depositReturned === "Partly" || frustration === "Deposit issues";
    const redCount = allFlags.filter((f) => ALL_RED.includes(f)).length;
    if (depositBad) return { name: "The Deposit Warrior 🛡️", blurb: "You know your rights, and you're not letting your deposit go quietly." };
    if (frustration === "No major issues" && overall.rating >= 4 && rentAgain === "Yes")
      return { name: "The Lucky One 🍀", blurb: "A good landlord and a warm flat. Proof they exist. Credit where it's due." };
    if (redCount >= 4) return { name: "The Red-Flag Reporter 🚩", blurb: "You spotted every warning sign. The next tenant will thank you." };
    if (rentAgain === "No" || overall.rating <= 2)
      return { name: "The Survivor 🎯", blurb: "You made it out. Now your story warns the next person off." };
    return { name: "The Straight-Talker 🎤", blurb: "Honest, fair, and exactly what future renters need to hear." };
  }
  const who_persona = persona();
  const impactArea = (property.area || property.postcode || "your area").trim();

  return (
    <div className="flow">
      <div className="flow-top">
        <button
          type="button"
          className={backVisible ? "flow-back on" : "flow-back"}
          onClick={goPrev}
          tabIndex={backVisible ? 0 : -1}
          aria-hidden={!backVisible}
        >
          &larr; Back
        </button>
        <span className="flow-step ticket">{progressLabel}</span>
      </div>
      <div className="flow-prog">
        <i style={{ width: `${width}%` }} />
      </div>

      <div className="flow-body" ref={bodyRef}>
        {/* 0 — frustration */}
        <div {...screenProps(0)}>
          <p className="q">What&apos;s been the villain of your rental era?</p>
          <p className="q-help">One tap. This is the pain we build to fix first.</p>
          <div className="chips" role="radiogroup" aria-label="What's been frustrating">
            {FRUSTRATIONS.map((f) => (
              <button
                key={f.label}
                type="button"
                className="chip"
                role="radio"
                aria-checked={frustration === f.label}
                onClick={() => selectFrustration(f)}
              >
                <span className="em" aria-hidden="true">{f.em}</span> {f.label}
              </button>
            ))}
          </div>
          {reaction ? <div className={`react ${reaction.tone}`}>{reaction.text}</div> : null}
        </div>

        {/* 1 — who */}
        <div {...screenProps(1)}>
          <p className="q">Who are you reviewing?</p>
          <p className="q-help">This decides which reviews we ask you for.</p>
          <div className="chips" role="radiogroup" aria-label="Who you rent from">
            {WHO_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                className="chip"
                role="radio"
                aria-checked={who === o.value}
                onClick={() => selectWho(o.value)}
              >
                <span className="em" aria-hidden="true">{o.em}</span> {o.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2 — landlord */}
        <div {...screenProps(2)}>
          <p className="q">Review your landlord</p>
          <p className="q-help">Honest and fair. Published anonymously, never your name.</p>
          <div className="field">
            <label className="lbl" htmlFor="review-landlord-name">Landlord name</label>
            <input id="review-landlord-name" className="inp" placeholder="Landlord or company name" value={landlord.name}
              onChange={(e) => setLandlord({ ...landlord, name: e.target.value })} />
          </div>
          <div className="field">
            <label className="lbl">Rating</label>
            <Stars name="Landlord" value={landlord.rating} onChange={(v) => setLandlord({ ...landlord, rating: v })} />
          </div>
          <div className="field">
            <label className="lbl">Tap what fits</label>
            <FlagPicker sets={FLAGS.landlord} value={landlord.flags} onToggle={(f) => toggleFlag(setLandlord, f)} />
          </div>
          <div className="field">
            <label className="lbl" htmlFor="review-landlord-note">One thing future tenants should know before renting?</label>
            <textarea id="review-landlord-note" className="txta" placeholder="The thing you wish someone had told you…" value={landlord.text}
              onChange={(e) => setLandlord({ ...landlord, text: e.target.value })} />
            <Suggs items={SUGG.landlord} onPick={(t) => setLandlord((p) => ({ ...p, text: appendText(p.text, t) }))} />
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!vLandlord} onClick={goNext}>Continue</button>
          </div>
        </div>

        {/* 3 — agent */}
        <div {...screenProps(3)}>
          <p className="q">Review the letting agent</p>
          <p className="q-help">The agency you dealt with, if any.</p>
          <div className="field">
            <label className="lbl" htmlFor="review-agent-name">Agent or agency name</label>
            <input id="review-agent-name" className="inp" placeholder="Agency name" value={agent.name}
              onChange={(e) => setAgent({ ...agent, name: e.target.value })} />
          </div>
          <div className="field">
            <label className="lbl">Rating</label>
            <Stars name="Agent" value={agent.rating} onChange={(v) => setAgent({ ...agent, rating: v })} />
          </div>
          <div className="field">
            <label className="lbl">Tap what fits</label>
            <FlagPicker sets={FLAGS.agent} value={agent.flags} onToggle={(f) => toggleFlag(setAgent, f)} />
          </div>
          <div className="field">
            <label className="lbl" htmlFor="review-agent-note">One thing future tenants should know about this agent?</label>
            <textarea id="review-agent-note" className="txta" placeholder="Fees, referencing, responsiveness?" value={agent.text}
              onChange={(e) => setAgent({ ...agent, text: e.target.value })} />
            <Suggs items={SUGG.agent} onPick={(t) => setAgent((p) => ({ ...p, text: appendText(p.text, t) }))} />
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!vAgent} onClick={goNext}>Continue</button>
          </div>
        </div>

        {/* 4 — place + neighbourhood (property merged with area) */}
        <div {...screenProps(4)}>
          <p className="q">Your place &amp; the neighbourhood</p>
          <p className="q-help">Two quick ratings for where you actually lived.</p>
          <div className="field">
            <AddressLookup onSelect={onAddressSelect} />
            {property.address ? <div className="picked on">✓ {property.address}</div> : null}
          </div>
          <div className="field">
            <label className="lbl">The property</label>
            <Stars name="Property" value={property.rating} onChange={(v) => setProperty({ ...property, rating: v })} />
          </div>
          <div className="field">
            <label className="lbl">Tap what fits</label>
            <FlagPicker sets={FLAGS.property} value={property.flags} onToggle={(f) => toggleFlag(setProperty, f)} />
          </div>
          <div className="field">
            <label className="lbl" htmlFor="review-property-note">What surprised you after moving in that the viewing didn&apos;t show?</label>
            <textarea id="review-property-note" className="txta" placeholder="The hidden stuff a listing never tells you…" value={property.text}
              onChange={(e) => setProperty({ ...property, text: e.target.value })} />
            <Suggs items={SUGG.property} onPick={(t) => setProperty((p) => ({ ...p, text: appendText(p.text, t) }))} />
          </div>
          <div className="field">
            <label className="lbl">Photos of the place <span className="opt">Optional</span></label>
            <ReviewPhotoUploader getDraftId={getDraftId} />
          </div>

          <div className="qgroup">
            <p className="qsub">Now the neighbourhood</p>
            <div className="field">
              <label className="lbl" htmlFor="review-area">Area</label>
              <input id="review-area" className="inp" placeholder="Filled from your postcode, or type it" value={area.name}
                onChange={(e) => setArea({ ...area, name: e.target.value })} />
            </div>
            <div className="field">
              <label className="lbl">Rating</label>
              <Stars name="Area" value={area.rating} onChange={(v) => setArea({ ...area, rating: v })} />
            </div>
            <div className="field">
              <label className="lbl">Tap what fits</label>
              <FlagPicker sets={FLAGS.area} value={area.flags} onToggle={(f) => toggleFlag(setArea, f)} />
            </div>
            {areaNoteOpen || area.text.trim() !== "" ? (
              <div className="field">
                <label className="lbl" htmlFor="review-area-note">Anything people only learn after living here? <span className="opt">Optional</span></label>
                <textarea id="review-area-note" className="txta" placeholder="Local knowledge a newcomer wouldn't have…" value={area.text}
                  onChange={(e) => setArea({ ...area, text: e.target.value })} />
                <Suggs items={SUGG.area} onPick={(t) => setArea((p) => ({ ...p, text: appendText(p.text, t) }))} />
              </div>
            ) : (
              <button type="button" className="linkish" onClick={() => setAreaNoteOpen(true)}>
                + Add a note about the area <span className="opt">Optional</span>
              </button>
            )}
          </div>

          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!vPlace} onClick={goNext}>Continue</button>
          </div>
        </div>

        {/* 5 — wrap-up: title + overall score + quick taps + student */}
        <div {...screenProps(5)}>
          <p className="q">Wrap up your review</p>
          <p className="q-help">A title, one overall score, then a few quick taps.</p>
          <div className="field">
            <label className="lbl" htmlFor="review-title">Title your review</label>
            <input id="review-title" className="inp" placeholder="e.g. Lovely flat, slow landlord" value={overall.title}
              onChange={(e) => setOverall({ ...overall, title: e.target.value })} />
            <div className="sugg-lbl">Quick pick — tap to use, then edit</div>
            <div className="suggs">
              {SUGG.title.map((t) => (
                <button key={t} type="button" className="sugg" onClick={() => setOverall((p) => ({ ...p, title: t }))}>{t}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label className="lbl">Overall rating</label>
            <Stars name="Overall" big value={overall.rating} onChange={(v) => setOverall({ ...overall, rating: v })} />
            <div className="star-lbl">{OVERALL_LABELS[overall.rating]}</div>
          </div>

          <p className="qdiv">⚡ Quick taps</p>
          <div className="qgroup">
            <p className="qsub">How long did you live there?</p>
            <div className="opts">
              {STAY_OPTS.map((o) => (
                <button key={o} type="button" className={`opt${stayLength === o ? " on" : ""}`} onClick={() => setStayLength(o)}>{o}</button>
              ))}
            </div>
          </div>
          <div className="qgroup">
            <p className="qsub">What was the monthly rent?</p>
            <p className="qhint">Your share, roughly. Kept private, only used for anonymised averages.</p>
            <div className="opts">
              {RENT_OPTS.map((o) => (
                <button key={o} type="button" className={`opt${rentAmount === o ? " on" : ""}`} onClick={() => setRentAmount(o)}>{o}</button>
              ))}
            </div>
          </div>
          <div className="qgroup">
            <p className="qsub">Would you rent it again?</p>
            <div className="opts">
              {AGAIN_OPTS.map((o) => (
                <button key={o} type="button" className={`opt${rentAgain === o ? " on" : ""}`} onClick={() => setRentAgain(o)}>{o}</button>
              ))}
            </div>
          </div>
          <div className="qgroup">
            <p className="qsub">Did you get your full deposit back?</p>
            <div className="opts">
              {DEPOSIT_OPTS.map((o) => (
                <button key={o} type="button" className={`opt${depositReturned === o ? " on" : ""}`} onClick={() => setDepositReturned(o)}>{o}</button>
              ))}
            </div>
            {depositReaction() ? <div className="react warm">{depositReaction()}</div> : null}
          </div>
          <div className="qgroup">
            <p className="qsub">Are you a university student? <span className="opt">Optional</span></p>
            <div className="opts" role="radiogroup" aria-label="University student">
              <button type="button" className={`opt${student === "yes" ? " on" : ""}`} role="radio" aria-checked={student === "yes"} onClick={() => setStudent(student === "yes" ? "" : "yes")}>Yes</button>
              <button type="button" className={`opt${student === "no" ? " on" : ""}`} role="radio" aria-checked={student === "no"} onClick={() => setStudent(student === "no" ? "" : "no")}>No</button>
            </div>
            {student === "yes" ? (
              <div className="uni on">
                <div className="field" style={{ marginTop: 14 }}>
                  <label className="lbl" htmlFor="review-university">Which university?</label>
                  <input id="review-university" className="inp" list="wl-unis" placeholder="Start typing…" value={university}
                    onChange={(e) => setUniversity(e.target.value)} />
                  <datalist id="wl-unis">
                    {UK_UNIVERSITIES.map((u) => (
                      <option key={u} value={u} />
                    ))}
                  </datalist>
                </div>
              </div>
            ) : null}
          </div>

          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!vWrap} onClick={goNext}>Continue</button>
          </div>
        </div>

        {/* 6 — confirm: name + email + consent + submit (the light coda) */}
        <div {...screenProps(6)}>
          <div className="give-note">
            <span className="em" aria-hidden="true">🎉</span>
            <span>That&apos;s your review done &mdash; thank you. One last step so we can confirm it.</span>
          </div>
          <p className="q">Where should we send your confirmation?</p>
          <div className="field">
            <label className="lbl" htmlFor="review-first-name">Your first name <span className="q-help" style={{ display: "inline" }}>— we never publish it</span></label>
            <input id="review-first-name" className="inp" placeholder="Your first name" autoComplete="given-name" value={name}
              onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label className="lbl" htmlFor="review-email">Email</label>
            <input id="review-email" className="inp" type="email" placeholder="you@example.com" autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} />
          </div>
          <label className="consent">
            <input type="checkbox" checked={consentWaitlist} onChange={(e) => setConsentWaitlist(e.target.checked)} />
            <span>Add me to the <b>Accqui renter waitlist</b> and email me when the platform opens near me.</span>
          </label>
          <label className="consent">
            <input type="checkbox" checked={consentPublic} onChange={(e) => setConsentPublic(e.target.checked)} />
            <span>I&apos;m happy for my review to be shown <b>publicly and anonymously</b>, never with my name.</span>
          </label>
          <p className="reassure">
            🔒 We never charge landlords, so no one can pay to bury a review.
          </p>
          {error ? <p className="flow-error" role="alert">{error}</p> : null}
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!vConfirm || submitting} onClick={handleSubmit}>
              {submitting ? "Submitting…" : "Submit review + join waitlist"}
            </button>
          </div>
        </div>

        {/* 7 — success / wrapped */}
        <div {...screenProps(7)}>
          <div className="done">
            <div className="em" aria-hidden="true">🎉</div>
            <h2>{name.trim() ? `${name.trim()}, your review is in.` : "Your review is in."}</h2>
            <div className="wrapped">
              <div className="wk">Your tenancy, wrapped</div>
              <div className="wrow"><span>Overall</span><span>{"★".repeat(Math.max(0, overall.rating))}{"☆".repeat(5 - Math.max(0, overall.rating))}</span></div>
              {stayLength ? <div className="wrow"><span>Lived here</span><span>{stayLength}</span></div> : null}
              {topFlag ? <div className="wrow"><span>Top flag</span><span>{topFlag}</span></div> : null}
              {rentAgain ? <div className="wrow"><span>Rent again</span><span>{rentAgain}</span></div> : null}
              <div className="persona"><b>You&apos;re {who_persona.name}</b><p>{who_persona.blurb}</p></div>
            </div>
            <p className="impact">🔑 Your review is now part of <b>{impactArea}</b>&apos;s history, the next renter there sees the truth before they sign.</p>
            <div className="tick">✓ Waitlist confirmed. Your review is shown anonymously, never with your name.</div>
            <WrappedShareButton
              area={impactArea}
              overallRating={overall.rating}
              stayLength={stayLength}
              rentAmount={rentAmount}
              rentAgain={rentAgain}
              topFlag={topFlag}
              personaName={who_persona.name}
              personaBlurb={who_persona.blurb}
            />
          </div>
        </div>

        {confetti.map((c) => (
          <div key={c.id} className="confetti" aria-hidden="true"
            style={{ left: c.left, background: c.bg, animationDelay: c.delay, width: c.size, height: c.size }} />
        ))}
      </div>
    </div>
  );
}
