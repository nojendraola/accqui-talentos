"use client";

// StoryFlow — the anonymous one-question-per-screen pager for /story.
//
// Deliberately self-contained: it reuses the GLOBAL play CSS classes
// (.dsgn-play, .play-flow__*, .play-optcard, .play-field, .play-checkbox)
// for visual continuity with the apply flow, but imports NOTHING from
// src/components/join/** — no drafts, no OTP, no account. State lives in
// this tab until the final consent screen submits it in one server-action
// call.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { submitStory } from "@/app/story/actions";

const STORY_MAX = 8000;
const FOLLOWUP_MAX = 4000;

// Copied verbatim from the application flow's issues_experienced screen so
// the two datasets stay comparable. Copied, not imported — /story must not
// pull in the recruitment flow.
const ISSUE_LABELS = [
  "Deposit disputes",
  "Maintenance issues",
  "Scam listings",
  "Hidden fees",
  "Guarantor problems",
  "Utility setup problems",
  "Poor communication",
];

const RENTED_OPTIONS = [
  { id: "previously", label: "Yes, previously" },
  { id: "currently", label: "Yes, currently" },
  { id: "no", label: "No" },
];

type StepId =
  | "rented"
  | "city"
  | "story"
  | "discovered"
  | "issues"
  | "challenged"
  | "wished"
  | "consent";

const STEPS: StepId[] = [
  "rented",
  "city",
  "story",
  "discovered",
  "issues",
  "challenged",
  "wished",
  "consent",
];

const HEADINGS: Record<StepId, string> = {
  rented: "Have you rented in the UK?",
  city: "Roughly where?",
  story: "Tell us what happened.",
  // The founding-belief research question — optional, mirrors the testimony
  // wall's closing invitation on the homepage.
  discovered: "What did you only find out after you'd moved in?",
  issues: "Which of these did you experience?",
  challenged: "Did you challenge it? What happened?",
  wished: "What should exist that doesn't?",
  consent: "Last thing: your permission.",
};

// Visually-hidden styles for the honeypot field. Kept off-screen rather than
// display:none so naive bots still "see" and fill it.
const HONEYPOT_STYLE: React.CSSProperties = {
  position: "absolute",
  left: "-9999px",
  width: 1,
  height: 1,
  overflow: "hidden",
};

export function StoryFlow() {
  const [stepIndex, setStepIndex] = useState(0);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Answers — all optional except `story`.
  const [everRented, setEverRented] = useState("");
  const [city, setCity] = useState("");
  const [story, setStory] = useState("");
  const [discoveredAfter, setDiscoveredAfter] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [challenged, setChallenged] = useState("");
  const [wished, setWished] = useState("");
  const [consentResearch, setConsentResearch] = useState(false);
  const [consentPublish, setConsentPublish] = useState(false);
  const [wantsUpdates, setWantsUpdates] = useState(false);
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState(""); // honeypot — humans never see it

  const step = STEPS[stepIndex];
  const progress = done ? 1 : (stepIndex + 1) / STEPS.length;

  // a11y: move focus to the heading on every screen change (not on first
  // paint — stealing focus on page load would skip the skip-link).
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    headingRef.current?.focus();
  }, [stepIndex, done]);

  const autoAdvanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (autoAdvanceTimer.current) clearTimeout(autoAdvanceTimer.current);
  }, []);

  const goNext = useCallback(() => {
    setError(null);
    setStepIndex((i) => Math.min(i + 1, STEPS.length - 1));
  }, []);

  const goBack = useCallback(() => {
    setError(null);
    setStepIndex((i) => Math.max(i - 1, 0));
  }, []);

  // Screen 1 never blocks: any of the three options advances after a short
  // beat so the selection state is visible before the screen moves on.
  const chooseRented = useCallback((id: string) => {
    setEverRented(id);
    setError(null);
    if (autoAdvanceTimer.current) clearTimeout(autoAdvanceTimer.current);
    autoAdvanceTimer.current = setTimeout(() => {
      setStepIndex((i) => (STEPS[i] === "rented" ? i + 1 : i));
    }, 240);
  }, []);

  const onContinue = useCallback(() => {
    if (step === "story" && story.trim().length === 0) {
      setError("We need the story itself. A sentence is plenty.");
      return;
    }
    goNext();
  }, [step, story, goNext]);

  const toggleIssue = useCallback((label: string) => {
    setIssues((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label],
    );
  }, []);

  const handleSubmit = useCallback(async () => {
    if (submitting) return;
    if (!consentResearch) return; // button is disabled, but belt-and-braces
    const cleanEmail = email.trim().toLowerCase();
    if (wantsUpdates && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      setError("That email doesn't look right. Check it, or untick the email box.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitStory({
        ever_rented: everRented || null,
        city: city.trim() || null,
        story: story.trim(),
        discovered_after: discoveredAfter.trim() || null,
        issues,
        challenged: challenged.trim() || null,
        wished_existed: wished.trim() || null,
        consent_research: consentResearch,
        consent_publish: consentPublish,
        wants_updates: wantsUpdates,
        email: wantsUpdates ? cleanEmail : null,
        source: document.referrer || "direct",
        website,
      });
      if (res.ok) {
        setDone(true);
      } else {
        setError(res.message);
        setSubmitting(false);
      }
    } catch (err) {
      console.error("[story] submit threw:", err);
      setError("We couldn't save your story just then. Give it a moment and try again. Your words are still in this tab.");
      setSubmitting(false);
    }
  }, [
    submitting, consentResearch, email, wantsUpdates, everRented, city,
    story, discoveredAfter, issues, challenged, wished, consentPublish, website,
  ]);

  const showSkip =
    step === "city" ||
    step === "discovered" ||
    step === "issues" ||
    step === "challenged" ||
    step === "wished";

  return (
    <div className="dsgn-play">
      <a href="#story-main" className="play-skip">Skip to content</a>
      <div className="play-flow">
        {/* Floating chrome: Back pill (left) · logo home-link (centre) ·
            spacer (right, keeps the logo centred via the 3-col grid) */}
        <div className="play-flow__top">
          <div className="play-flow__top-row">
            <button
              type="button"
              className="play-flow__back"
              onClick={goBack}
              disabled={stepIndex === 0 || done}
              aria-label="Back"
            >
              <span className="play-flow__back__arrow" aria-hidden="true">‹</span>
              Back
            </button>
            <Logo variant="lockup" size="sm" href="/home" ariaLabel="Accqui platform home" />
            <div aria-hidden="true" />
          </div>
          <div
            className="play-flow__progress"
            role="progressbar"
            aria-label="Story progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div
              className="play-flow__progress-fill"
              style={{ width: `${Math.max(4, progress * 100)}%` }}
            />
          </div>
        </div>

        <main id="story-main" className="play-flow__main">
          <div className="play-flow__col">
            {done ? (
              <div className="play-flow__screen play-flow__interstitial" key="done">
                <div className="play-flow__ix-emoji" aria-hidden="true">💛</div>
                <h2
                  className="play-flow__ix-title"
                  tabIndex={-1}
                  ref={headingRef}
                  style={{ outline: "none" }}
                >
                  Thank you. Truly.
                </h2>
                <p className="play-flow__ix-body">
                  A person reads every story, yours included.
                  {wantsUpdates && email.trim()
                    ? " You left an email, so you'll be among the first to hear what we learn."
                    : ""}
                </p>
                <div className="play-flow__cta-row">
                  <Link href="/" className="play-flow__cta">
                    Join the waitlist
                    <span className="play-flow__cta__arrow" aria-hidden="true">→</span>
                  </Link>
                  <Link href="/home" className="play-flow__skip">
                    Back to Accqui
                  </Link>
                </div>
              </div>
            ) : (
              <div className="play-flow__screen" key={step}>
                <h2
                  id="story-heading"
                  className="play-flow__heading"
                  tabIndex={-1}
                  ref={headingRef}
                  style={{ outline: "none" }}
                >
                  {HEADINGS[step]}
                </h2>

                <div className="play-flow__card">
                  {step === "rented" && (
                    <div
                      className="play-flow__options"
                      role="radiogroup"
                      aria-labelledby="story-heading"
                    >
                      {RENTED_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className="play-optcard"
                          role="radio"
                          aria-checked={everRented === opt.id}
                          onClick={() => chooseRented(opt.id)}
                        >
                          <span className="play-optcard__body">
                            <span className="play-optcard__label">{opt.label}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {step === "city" && (
                    <label className="play-field">
                      <span className="play-field__label">Town or city</span>
                      <input
                        type="text"
                        className="play-input"
                        value={city}
                        placeholder="Leeds"
                        autoComplete="address-level2"
                        maxLength={120}
                        onChange={(e) => setCity(e.target.value)}
                      />
                    </label>
                  )}

                  {step === "story" && (
                    <StoryTextarea
                      label="Your story"
                      value={story}
                      max={STORY_MAX}
                      onChange={(v) => { setStory(v); setError(null); }}
                    />
                  )}

                  {step === "discovered" && (
                    <StoryTextarea
                      label="What you found out"
                      value={discoveredAfter}
                      max={FOLLOWUP_MAX}
                      onChange={setDiscoveredAfter}
                    />
                  )}

                  {step === "issues" && (
                    <div
                      className="play-flow__options"
                      role="group"
                      aria-labelledby="story-heading"
                    >
                      {ISSUE_LABELS.map((label) => (
                        <button
                          key={label}
                          type="button"
                          className="play-optcard"
                          aria-pressed={issues.includes(label)}
                          onClick={() => toggleIssue(label)}
                        >
                          <span className="play-optcard__body">
                            <span className="play-optcard__label">{label}</span>
                          </span>
                          <span className="play-optcard__check" aria-hidden="true">
                            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                              <path
                                d="M3.5 8.5l3 3 6-7"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {step === "challenged" && (
                    <StoryTextarea
                      label="What you tried"
                      value={challenged}
                      max={FOLLOWUP_MAX}
                      onChange={setChallenged}
                    />
                  )}

                  {step === "wished" && (
                    <StoryTextarea
                      label="What you wish existed"
                      value={wished}
                      max={FOLLOWUP_MAX}
                      onChange={setWished}
                    />
                  )}

                  {step === "consent" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      <label className="play-checkbox" style={{ alignItems: "flex-start" }}>
                        <input
                          type="checkbox"
                          checked={consentResearch}
                          onChange={(e) => { setConsentResearch(e.target.checked); setError(null); }}
                          required
                          aria-required="true"
                        />
                        {/* Truth review R1: at the moment of consent the row
                            holds email/city verbatim when given — anonymisation
                            applies to publication and the 24-month purge, so
                            the label must scope the claim to publication. */}
                        <span className="play-checkbox__label">
                          Store and analyse my story, anonymised in anything
                          we publish
                          <span style={{ marginLeft: 4, color: "var(--coral)" }} aria-label="required">*</span>
                        </span>
                      </label>
                      <label className="play-checkbox" style={{ alignItems: "flex-start" }}>
                        <input
                          type="checkbox"
                          checked={consentPublish}
                          onChange={(e) => setConsentPublish(e.target.checked)}
                        />
                        <span className="play-checkbox__label">
                          You can publish anonymised excerpts
                        </span>
                      </label>
                      <label className="play-checkbox" style={{ alignItems: "flex-start" }}>
                        <input
                          type="checkbox"
                          checked={wantsUpdates}
                          onChange={(e) => setWantsUpdates(e.target.checked)}
                        />
                        <span className="play-checkbox__label">
                          Email me what you learn
                        </span>
                      </label>
                      {wantsUpdates && (
                        <label className="play-field">
                          <span className="play-field__label">Email address</span>
                          <input
                            type="email"
                            className="play-input"
                            value={email}
                            autoComplete="email"
                            inputMode="email"
                            maxLength={254}
                            onChange={(e) => { setEmail(e.target.value); setError(null); }}
                          />
                        </label>
                      )}
                      {/* Honeypot — visually hidden, ignored by humans. */}
                      <label style={HONEYPOT_STYLE} aria-hidden="true">
                        Website
                        <input
                          type="text"
                          name="website"
                          value={website}
                          tabIndex={-1}
                          autoComplete="off"
                          onChange={(e) => setWebsite(e.target.value)}
                        />
                      </label>
                      <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: "var(--muted)" }}>
                        How we handle your data is in our{" "}
                        <a
                          href="/privacy"
                          target="_blank"
                          rel="noreferrer"
                          style={{ textDecoration: "underline", fontWeight: 600, color: "var(--blue-ink)" }}
                        >
                          privacy notice
                        </a>
                        .
                      </p>
                    </div>
                  )}
                </div>

                {step === "rented" ? (
                  <p className="play-flow__helper">
                    <InfoIcon />
                    <span>Anonymous. No account, no name needed.</span>
                  </p>
                ) : null}
                {step === "story" ? (
                  <p className="play-flow__helper">
                    <InfoIcon />
                    <span>As much or as little as you like. This is the bit that matters.</span>
                  </p>
                ) : null}
                {step === "discovered" ? (
                  <p className="play-flow__helper">
                    <InfoIcon />
                    <span>The thing the viewing didn&apos;t show you.</span>
                  </p>
                ) : null}
                {step === "issues" ? (
                  <p className="play-flow__helper">
                    <InfoIcon />
                    <span>Pick any that apply, or skip if none did.</span>
                  </p>
                ) : null}

                {error ? (
                  <p className="play-flow__error" role="alert">{error}</p>
                ) : null}

                {step !== "rented" ? (
                  <div className="play-flow__cta-row">
                    {step === "consent" ? (
                      <button
                        type="button"
                        className="play-flow__cta"
                        onClick={handleSubmit}
                        disabled={!consentResearch || submitting}
                      >
                        {submitting ? "Sending…" : "Send my story"}
                        {!submitting && (
                          <span className="play-flow__cta__arrow" aria-hidden="true">→</span>
                        )}
                      </button>
                    ) : (
                      <button type="button" className="play-flow__cta" onClick={onContinue}>
                        Continue
                        <span className="play-flow__cta__arrow" aria-hidden="true">→</span>
                      </button>
                    )}
                    {showSkip ? (
                      <button type="button" className="play-flow__skip" onClick={goNext}>
                        Skip this one
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

// Labelled textarea with a quiet character count that appears only when the
// writer is close to the cap (no point counting down from 8,000).
function StoryTextarea({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: string;
  max: number;
  onChange: (v: string) => void;
}) {
  const nearCap = value.length >= max - 500;
  return (
    <label className="play-field">
      <span className="play-field__label">{label}</span>
      <textarea
        className="play-textarea"
        value={value}
        rows={7}
        maxLength={max}
        onChange={(e) => onChange(e.target.value)}
      />
      {nearCap ? (
        <span style={{ fontSize: 13, color: "var(--muted)" }} aria-live="polite">
          {value.length.toLocaleString("en-GB")} / {max.toLocaleString("en-GB")}
        </span>
      ) : null}
    </label>
  );
}

function InfoIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 7.2v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="4.8" r="0.9" fill="currentColor" />
    </svg>
  );
}
