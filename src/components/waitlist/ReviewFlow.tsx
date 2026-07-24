"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { AddressLookup } from "@/components/address/AddressLookup";
import { submitRentingReview } from "@/app/review-actions";

// One-question-per-screen renting-review flow, ported from the approved
// mockup. The visual language (screens stacked absolutely, only the active one
// in flow so the card grows to fit) is preserved; the demo's imperative JS is
// re-expressed as React state.
//
// Flow order (12 screens): frustration → who → landlord? → agent? → property →
// area → overall → student → name → email → consent → success. Landlord/agent
// screens are conditional on the "who are you reviewing" answer.

// Contract shape the server action expects. Declared locally (not imported)
// so this component stays decoupled from review-actions' own type export;
// TypeScript matches it structurally at the call site.
type Who = "landlord" | "both" | "agent";
type YesNo = "" | "yes" | "no";

type ReviewPayload = {
  frustration: string;
  reviewingWho: Who;
  landlord: { name: string; rating: number; text: string } | null;
  agent: { name: string; rating: number; text: string } | null;
  property: {
    address: string;
    postcode: string;
    area: string;
    rating: number;
    text: string;
    stillLiving: boolean;
  };
  area: { name: string; rating: number; text: string };
  overall: { title: string; rating: number };
  isStudent: boolean;
  university: string | null;
  name: string;
  email: string;
  consentGiveaway: boolean;
  consentPublic: boolean;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOTAL = 12;

const FRUSTRATIONS = [
  { em: "💸", label: "Getting my deposit back" },
  { em: "🔧", label: "Repairs being ignored" },
  { em: "🍄", label: "Mould and damp" },
  { em: "📈", label: "Rent going up" },
  { em: "📦", label: "Being told to leave" },
  { em: "🤐", label: "The agent going silent" },
  { em: "💬", label: "Something else" },
] as const;

const WHO_OPTIONS: { em: string; label: string; value: Who }[] = [
  { em: "🧑", label: "My landlord", value: "landlord" },
  { em: "🤝", label: "Landlord and letting agent", value: "both" },
  { em: "🏢", label: "Letting agent only", value: "agent" },
];

const OVERALL_LABELS = ["", "Rough", "Not great", "Mixed", "Mostly ok", "Great"];

const CONFETTI_COLORS = ["#2d5bff", "#4f74ff", "#c6f24e", "#ff4d6d", "#f5a623"];

type Confetti = { id: number; left: string; bg: string; delay: string; size: string };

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

export function ReviewFlow() {
  // cur (drives progress + back button); updates immediately on navigation.
  const [step, setStep] = useState(0);
  // The screen that currently carries `.active`. Delayed behind `step` so the
  // outgoing screen can play its exit before the next one slides in.
  const [activated, setActivated] = useState(0);
  // Outgoing screen holding `.exit` during the 150ms hand-off (forward only).
  const [exiting, setExiting] = useState<number | null>(null);
  const reduced = useReducedMotion() ?? false;

  const [frustration, setFrustration] = useState("");
  const [who, setWho] = useState<Who | "">("");
  const [landlord, setLandlord] = useState({ name: "", rating: 0, text: "" });
  const [agent, setAgent] = useState({ name: "", rating: 0, text: "" });
  const [property, setProperty] = useState({
    address: "",
    postcode: "",
    area: "",
    rating: 0,
    text: "",
    still: "" as YesNo,
  });
  const [area, setArea] = useState({ name: "", rating: 0, text: "" });
  const [overall, setOverall] = useState({ title: "", rating: 0 });
  const [student, setStudent] = useState<YesNo>("");
  const [university, setUniversity] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consentGiveaway, setConsentGiveaway] = useState(false);
  const [consentPublic, setConsentPublic] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confetti, setConfetti] = useState<Confetti[]>([]);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const transitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confettiTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (transitionTimer.current) clearTimeout(transitionTimer.current);
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
      if (confettiTimer.current) clearTimeout(confettiTimer.current);
    },
    [],
  );

  // Screen 2 = landlord review (skip when reviewing the agent only).
  // Screen 3 = agent review (skip when reviewing the landlord only).
  const isVisible = (i: number) => {
    if (i === 2) return who !== "agent";
    if (i === 3) return who !== "landlord";
    return true;
  };
  const order: number[] = [];
  for (let i = 0; i < TOTAL; i++) if (isVisible(i)) order.push(i);

  const pos = order.indexOf(step);
  const rawPct = order.length ? Math.round(((pos + 1) / order.length) * 100) : 8;
  const width = Math.min(rawPct, 100);

  const backVisible = order.indexOf(step) > 0 && step < 11;
  const stepLabel = step >= 11 ? "Done" : `Step ${pos + 1} of ${order.length - 1}`;

  function transitionTo(target: number, dir: "fwd" | "back") {
    if (target === step) return;
    if (transitionTimer.current) clearTimeout(transitionTimer.current);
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
    advanceTimer.current = setTimeout(fn, reduced ? 0 : 220);
  }

  function selectFrustration(label: string) {
    setFrustration(label);
    scheduleAdvance(() => transitionTo(1, "fwd"));
  }
  function selectWho(value: Who) {
    setWho(value);
    // Jump straight to the first visible review screen for this choice so the
    // navigation never relies on a stale `who` value.
    scheduleAdvance(() => transitionTo(value === "agent" ? 3 : 2, "fwd"));
  }

  function onAddressSelect(a: { full: string; postcode: string; area: string }) {
    setProperty((p) => ({ ...p, address: a.full, postcode: a.postcode, area: a.area }));
    setArea((ar) => (ar.name ? ar : { ...ar, name: a.area }));
  }

  function fireConfetti() {
    const pieces: Confetti[] = Array.from({ length: 28 }, (_, i) => {
      const size = `${5 + Math.random() * 6}px`;
      return {
        id: i,
        left: `${8 + Math.random() * 84}%`,
        bg: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        delay: `${Math.random() * 0.35}s`,
        size,
      };
    });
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
          : { name: landlord.name.trim(), rating: landlord.rating, text: landlord.text.trim() },
      agent:
        who === "landlord"
          ? null
          : { name: agent.name.trim(), rating: agent.rating, text: agent.text.trim() },
      property: {
        address: property.address,
        postcode: property.postcode,
        area: property.area,
        rating: property.rating,
        text: property.text.trim(),
        stillLiving: property.still === "yes",
      },
      area: { name: area.name.trim(), rating: area.rating, text: area.text.trim() },
      overall: { title: overall.title.trim(), rating: overall.rating },
      isStudent: student === "yes",
      university: student === "yes" ? university.trim() || null : null,
      name: name.trim(),
      email: email.trim(),
      consentGiveaway,
      consentPublic,
    };
    try {
      const res = await submitRentingReview(payload);
      if (res?.ok) {
        transitionTo(11, "fwd");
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
  // Non-active screens stay mounted (so the card can size to the active one and
  // no field state is lost), but `inert` removes them from the tab order and
  // from assistive tech until they become active.
  const screenProps = (i: number) => ({
    className: screenClass(i),
    inert: activated === i ? undefined : true,
  });

  // Per-screen completeness (enables the Continue / Submit button).
  const v2 = landlord.name.trim() !== "" && landlord.rating > 0 && landlord.text.trim() !== "";
  const v3 = agent.name.trim() !== "" && agent.rating > 0 && agent.text.trim() !== "";
  const v4 =
    property.address !== "" &&
    property.rating > 0 &&
    property.text.trim() !== "" &&
    property.still !== "";
  const v5 = area.name.trim() !== "" && area.rating > 0 && area.text.trim() !== "";
  const v6 = overall.title.trim() !== "" && overall.rating > 0;
  const v7 = student === "no" || (student === "yes" && university.trim() !== "");
  const v8 = name.trim() !== "";
  const v9 = EMAIL_RE.test(email.trim());
  const v10 = consentGiveaway && consentPublic;

  const doneTitle = name.trim() ? `${name.trim()}, you're in.` : "You're in.";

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
        <span className="flow-step">{stepLabel}</span>
      </div>
      <div className="flow-prog">
        <i style={{ width: `${width}%` }} />
      </div>

      <div className="flow-body" ref={bodyRef}>
        {/* 0 — frustration */}
        <div {...screenProps(0)}>
          <p className="q">First, what&apos;s stung the most about renting?</p>
          <p className="q-help">One tap to start. This is the pain we build to fix first.</p>
          <div className="chips">
            {FRUSTRATIONS.map((f) => (
              <button
                key={f.label}
                type="button"
                className="chip"
                aria-checked={frustration === f.label}
                onClick={() => selectFrustration(f.label)}
              >
                <span className="em" aria-hidden="true">
                  {f.em}
                </span>{" "}
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* 1 — who */}
        <div {...screenProps(1)}>
          <p className="q">Who are you reviewing?</p>
          <p className="q-help">This decides which reviews we ask you for.</p>
          <div className="chips">
            {WHO_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                className="chip"
                aria-checked={who === o.value}
                onClick={() => selectWho(o.value)}
              >
                <span className="em" aria-hidden="true">
                  {o.em}
                </span>{" "}
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2 — landlord */}
        <div {...screenProps(2)}>
          <p className="q">Review your landlord</p>
          <p className="q-help">Honest and fair. We publish it anonymously, never your name.</p>
          <div className="field">
            <label className="lbl">Landlord name</label>
            <input
              className="inp"
              placeholder="Landlord or company name"
              value={landlord.name}
              onChange={(e) => setLandlord({ ...landlord, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="lbl">Rating</label>
            <Stars
              name="Landlord"
              value={landlord.rating}
              onChange={(v) => setLandlord({ ...landlord, rating: v })}
            />
          </div>
          <div className="field">
            <label className="lbl">What was your landlord like?</label>
            <textarea
              className="txta"
              placeholder="How did they handle repairs, deposits, communication?"
              value={landlord.text}
              onChange={(e) => setLandlord({ ...landlord, text: e.target.value })}
            />
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v2} onClick={goNext}>
              Continue
            </button>
          </div>
        </div>

        {/* 3 — agent */}
        <div {...screenProps(3)}>
          <p className="q">Review the letting agent</p>
          <p className="q-help">The agency you dealt with, if any.</p>
          <div className="field">
            <label className="lbl">Agent / agency name</label>
            <input
              className="inp"
              placeholder="Agency name"
              value={agent.name}
              onChange={(e) => setAgent({ ...agent, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="lbl">Rating</label>
            <Stars
              name="Agent"
              value={agent.rating}
              onChange={(v) => setAgent({ ...agent, rating: v })}
            />
          </div>
          <div className="field">
            <label className="lbl">What was the agent like?</label>
            <textarea
              className="txta"
              placeholder="Fees, referencing, responsiveness?"
              value={agent.text}
              onChange={(e) => setAgent({ ...agent, text: e.target.value })}
            />
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v3} onClick={goNext}>
              Continue
            </button>
          </div>
        </div>

        {/* 4 — property */}
        <div {...screenProps(4)}>
          <p className="q">Review your property</p>
          <div className="field">
            <label className="lbl">Postcode and address</label>
            <AddressLookup onSelect={onAddressSelect} />
            {property.address ? <div className="picked on">✓ {property.address}</div> : null}
          </div>
          <div className="field">
            <label className="lbl">Rating</label>
            <Stars
              name="Property"
              value={property.rating}
              onChange={(v) => setProperty({ ...property, rating: v })}
            />
          </div>
          <div className="field">
            <label className="lbl">What was the property like?</label>
            <textarea
              className="txta"
              placeholder="Condition, warmth, damp, what you wish you'd known?"
              value={property.text}
              onChange={(e) => setProperty({ ...property, text: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="lbl">Do you still live there?</label>
            <div className="yesno">
              <button
                type="button"
                className="yn"
                aria-checked={property.still === "yes"}
                role="radio"
                onClick={() => setProperty({ ...property, still: "yes" })}
              >
                Yes
              </button>
              <button
                type="button"
                className="yn"
                aria-checked={property.still === "no"}
                role="radio"
                onClick={() => setProperty({ ...property, still: "no" })}
              >
                No
              </button>
            </div>
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v4} onClick={goNext}>
              Continue
            </button>
          </div>
        </div>

        {/* 5 — area */}
        <div {...screenProps(5)}>
          <p className="q">Review your area</p>
          <p className="q-help">The neighbourhood you actually lived in.</p>
          <div className="field">
            <label className="lbl">Area</label>
            <input
              className="inp"
              placeholder="Filled from your postcode, or type it"
              value={area.name}
              onChange={(e) => setArea({ ...area, name: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="lbl">Rating</label>
            <Stars name="Area" value={area.rating} onChange={(v) => setArea({ ...area, rating: v })} />
          </div>
          <div className="field">
            <label className="lbl">What was the area like?</label>
            <textarea
              className="txta"
              placeholder="Safety, noise, transport, who it suits?"
              value={area.text}
              onChange={(e) => setArea({ ...area, text: e.target.value })}
            />
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v5} onClick={goNext}>
              Continue
            </button>
          </div>
        </div>

        {/* 6 — overall */}
        <div {...screenProps(6)}>
          <p className="q">Sum it up</p>
          <p className="q-help">A title and one overall score for your whole experience.</p>
          <div className="field">
            <label className="lbl">Title your review</label>
            <input
              className="inp"
              placeholder="e.g. Lovely flat, slow landlord"
              value={overall.title}
              onChange={(e) => setOverall({ ...overall, title: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="lbl">Overall rating</label>
            <Stars
              name="Overall"
              big
              value={overall.rating}
              onChange={(v) => setOverall({ ...overall, rating: v })}
            />
            <div className="star-lbl">{OVERALL_LABELS[overall.rating]}</div>
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v6} onClick={goNext}>
              Continue
            </button>
          </div>
        </div>

        {/* 7 — student */}
        <div {...screenProps(7)}>
          <p className="q">Are you a university student?</p>
          <p className="q-help">
            Everyone&apos;s entered either way. This just helps us understand the student picture.
          </p>
          <div className="yesno">
            <button
              type="button"
              className="yn"
              aria-checked={student === "yes"}
              role="radio"
              onClick={() => setStudent("yes")}
            >
              Yes
            </button>
            <button
              type="button"
              className="yn"
              aria-checked={student === "no"}
              role="radio"
              onClick={() => setStudent("no")}
            >
              No
            </button>
          </div>
          {student === "yes" ? (
            <div className="uni on">
              <div className="field" style={{ marginTop: 14 }}>
                <label className="lbl">Which university?</label>
                <input
                  className="inp"
                  placeholder="e.g. University of Leeds"
                  value={university}
                  onChange={(e) => setUniversity(e.target.value)}
                />
              </div>
            </div>
          ) : null}
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v7} onClick={goNext}>
              Continue
            </button>
          </div>
        </div>

        {/* 8 — name */}
        <div {...screenProps(8)}>
          <p className="q">What should we call you?</p>
          <p className="q-help">First name is plenty. We never publish it.</p>
          <div className="field">
            <input
              className="inp"
              placeholder="Your first name"
              autoComplete="given-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v8} onClick={goNext}>
              Continue
            </button>
          </div>
        </div>

        {/* 9 — email */}
        <div {...screenProps(9)}>
          <div className="give-note">
            <span className="em" aria-hidden="true">
              🎫
            </span>
            <span>
              Last step. This confirms your <b>giveaway entry</b>, we&apos;ll only email if you win
              or when Accqui opens near you.
            </span>
          </div>
          <p className="q">Where do we send your entry?</p>
          <div className="field">
            <input
              className="inp"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="cta-row">
            <button type="button" className="flow-cta" disabled={!v9} onClick={goNext}>
              Confirm my entry
            </button>
          </div>
        </div>

        {/* 10 — consent + submit */}
        <div {...screenProps(10)}>
          <p className="q">One last thing.</p>
          <p className="q-help">
            So we can run the draw fairly and share what renters live through.
          </p>
          <label className="consent">
            <input
              type="checkbox"
              checked={consentGiveaway}
              onChange={(e) => setConsentGiveaway(e.target.checked)}
            />
            <span>
              Enter me in the <b>Diljit ticket draw</b> and email me only if I win or when Accqui
              opens near me.
            </span>
          </label>
          <label className="consent">
            <input
              type="checkbox"
              checked={consentPublic}
              onChange={(e) => setConsentPublic(e.target.checked)}
            />
            <span>
              I&apos;m happy for my review to be shown <b>publicly and anonymously</b>, never with my
              name.
            </span>
          </label>
          <p className="reassure">
            🔒 Your name and email are never shown publicly, and your review appears anonymously.
            We&apos;re listening to renters first, because your voice matters. And we never charge
            landlords, so no one can pay to bury a bad review.
          </p>
          {error ? (
            <p className="flow-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="cta-row">
            <button
              type="button"
              className="flow-cta"
              disabled={!v10 || submitting}
              onClick={handleSubmit}
            >
              {submitting ? "Submitting…" : "Submit review + enter the draw"}
            </button>
            <div className="flow-cta-note">By entering you agree to the giveaway terms.</div>
          </div>
        </div>

        {/* 11 — success */}
        <div {...screenProps(11)}>
          <div className="done">
            <div className="em" aria-hidden="true">
              🎉
            </div>
            <h2>{doneTitle}</h2>
            <p>
              Your review is submitted, you&apos;ve joined the waitlist and entered the Diljit ticket
              draw. Check your inbox for a thank-you from us.
            </p>
            <div className="tick">🔒 Shown anonymously · never with your name</div>
          </div>
        </div>

        {confetti.map((c) => (
          <div
            key={c.id}
            className="confetti"
            aria-hidden="true"
            style={{
              left: c.left,
              background: c.bg,
              animationDelay: c.delay,
              width: c.size,
              height: c.size,
            }}
          />
        ))}
      </div>
    </div>
  );
}
