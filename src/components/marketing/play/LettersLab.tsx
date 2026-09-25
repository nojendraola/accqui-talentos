"use client";

/**
 * LETTERS LAB — Tool #02 interactive drafter
 * "Cited, dated, structured correspondence that gets landlords to respond."
 *
 * Typewriter approach: the full target text lives in a ref (targetRef). Selecting a
 * chip stores the letter and lets the <pre>'s ref callback (attachPre) start a
 * setInterval once the node mounts — AnimatePresence mode="wait" delays that mount
 * until the previous panel's exit animation finishes, so an immediate start would
 * find no node. The tick advances a ref-tracked index and writes via textContent —
 * zero React state updates inside the interval, fully lint-safe under React 19
 * strict mode. The interval is cleared whenever a new chip is selected or the
 * component unmounts. prefers-reduced-motion shows the full letter instantly.
 */

import { useRef, useEffect, useState, useCallback, useSyncExternalStore } from "react";
import { motion, AnimatePresence, MotionConfig } from "motion/react";
import { Logo } from "@/components/ui/Logo";

/* ─── Problem definitions ──────────────────────────────────────── */

interface Problem {
  id: string;
  label: string;
  accentClass: string;
  letter: string;
}

const TODAY = new Date().toLocaleDateString("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

const PROBLEMS: Problem[] = [
  {
    id: "deposit-deduction",
    label: "Unfair deposit deduction",
    accentClass: "ll-chip--blue",
    letter: `[Your name]
[Your address]
[Your email]

${TODAY}

Dear [Landlord / Agent name],

Re: Dispute of deposit deduction, [property address]

I am writing regarding the deductions proposed from my tenancy deposit of £[amount], held under [scheme name, e.g. DPS / TDS / mydeposits] with protection reference [XXXXXXXX].

Having reviewed your schedule of deductions dated [date], I dispute the following items on the grounds set out below.

First, the deduction for [item, e.g. professional cleaning] of £[amount] is not supported by the inventory prepared at the commencement of the tenancy. The check-out report does not identify any deficiency beyond fair wear and tear, as defined under the Tenancy Deposit Scheme's guidance and the model tenancy agreement.

Second, any landlord claiming deductions bears the evidential burden of demonstrating that the tenant caused the loss. No such evidence has been provided. I respectfully request that you supply itemised contractor invoices, pre- and post-tenancy photographs, and the signed check-in inventory within 14 days.

Should these items not be forthcoming, or should we be unable to reach agreement, I intend to raise a formal dispute with [scheme name] using the free adjudication service the scheme is required to offer under the Housing Act 2004 and its own rules.

I look forward to your prompt response within 14 days of the date of this letter.

Yours sincerely,

[Your name]

···
Draft only. Not legal advice. Accqui · accqui.com`,
  },
  {
    id: "broken-boiler",
    label: "Broken boiler",
    accentClass: "ll-chip--coral",
    letter: `[Your name]
[Your address]
[Your email]

${TODAY}

Dear [Landlord / Agent name],

Re: Urgent repair, boiler failure at [property address]

I am writing to formally notify you of a failure of the central heating and hot water system at the above address, which has been without function since [date]. This constitutes a serious disrepair matter requiring urgent attention.

Under Section 11 of the Landlord and Tenant Act 1985, you are legally obliged to keep in repair and proper working order the installations in the dwelling for the supply of water, gas, electricity, and for space heating and water heating. A broken boiler plainly falls within this duty.

I reported this verbally / by message on [date]. To date, no repair has been completed and no confirmed appointment has been provided. Given that this property lacks heating and hot water, essential services, the repair is urgent in nature.

I ask that you arrange a qualified engineer to attend and remedy the fault within 24 to 48 hours of receiving this letter, or within 7 days at the absolute latest. Please confirm the appointment date and time in writing.

If no satisfactory repair is arranged within this period, I reserve the right to contact my local council's environmental health team under the Housing Health and Safety Rating System (HHSRS), under which excess cold can be assessed as a Category 1 hazard.

Please treat this as a formal, dated record of my report.

Yours sincerely,

[Your name]

···
Draft only. Not legal advice. Accqui · accqui.com`,
  },
  {
    id: "mould-damp",
    label: "Mould & damp",
    accentClass: "ll-chip--lime",
    letter: `[Your name]
[Your address]
[Your email]

${TODAY}

Dear [Landlord / Agent name],

Re: Formal notice of damp and mould, [property address]

I write to formally bring to your attention a persistent and serious issue of damp and mould affecting the property at the above address, which I have been experiencing since approximately [date].

The affected areas include [e.g. bedroom ceiling, bathroom walls, kitchen windowsill]. I have attached / can provide photographs taken on [date] as evidence of the condition.

I want to be clear that this is not a result of lifestyle condensation. The mould is located on external walls and in areas with inadequate ventilation, consistent with penetrating or rising damp: a structural defect for which the landlord holds responsibility under Section 11 of the Landlord and Tenant Act 1985 and the Homes (Fitness for Human Habitation) Act 2018.

Mould growth of this nature presents a genuine risk to health, particularly for children, the elderly, and those with respiratory conditions. Under the Housing Health and Safety Rating System (HHSRS), damp and mould are classified as a potential Category 1 hazard.

I request that you arrange a proper inspection by a qualified surveyor or damp specialist within 14 days, and that any remedial works identified are carried out without undue delay. Painting over mould without treating the underlying cause will not be considered satisfactory.

Please acknowledge receipt of this letter and confirm next steps within 14 days.

Yours sincerely,

[Your name]

···
Draft only. Not legal advice. Accqui · accqui.com`,
  },
  {
    id: "repairs-ignored",
    label: "Repairs ignored",
    accentClass: "ll-chip--blue",
    letter: `[Your name]
[Your address]
[Your email]

${TODAY}

Dear [Landlord / Agent name],

Re: Outstanding repairs, formal notice, [property address]

This letter serves as formal, dated notice that the following repairs, reported on the date(s) indicated, remain outstanding and unaddressed.

Issue 1: [Description, e.g. broken extractor fan in bathroom], first reported [date]
Issue 2: [Description, e.g. loose banister on staircase], first reported [date]
Issue 3: [Description, e.g. faulty window latch in bedroom], first reported [date]

I have previously raised these matters by [message / email / telephone] on [dates]. I have received no confirmation of appointment, no timescale for repair, and no explanation for the delay.

Under Section 11 of the Landlord and Tenant Act 1985, you are required to maintain the structure, exterior, and installations of the property in good repair. The continued failure to act on reported defects may also give rise to liability under the Homes (Fitness for Human Habitation) Act 2018.

I am requesting that all of the above items are remedied, or that a confirmed repair schedule is provided to me in writing, within 14 days of this letter.

Should I not hear from you with a satisfactory response within this timeframe, I will consider contacting my local authority's housing team for an inspection under the HHSRS. I would prefer to resolve this between us.

Please treat this as a formal record.

Yours sincerely,

[Your name]

···
Draft only. Not legal advice. Accqui · accqui.com`,
  },
  {
    id: "hidden-fees",
    label: "Hidden fees",
    accentClass: "ll-chip--coral",
    letter: `[Your name]
[Your address]
[Your email]

${TODAY}

Dear [Landlord / Agent name],

Re: Query regarding charge of £[amount], [property address]

I am writing to query a charge of £[amount] that has been deducted from / requested in addition to my tenancy agreement, described as [fee description, e.g. "administration fee" / "inventory fee" / "renewal fee"].

Under the Tenant Fees Act 2019, which came into force on 1 June 2019, the range of permitted payments a landlord or agent may charge a tenant is strictly defined. Permitted payments are limited to: rent, a refundable tenancy deposit (capped at five weeks' rent where the annual rent is under £50,000), a refundable holding deposit (capped at one week's rent), payments in the event of a default, payments associated with early termination if requested by the tenant, payments for utilities and council tax, and a fee for changing the tenancy at the tenant's request (capped at £50, or reasonable costs incurred if higher).

The charge described above does not appear to fall within any of the above categories. If it does, I would be grateful if you could explain which category applies and provide the relevant statutory basis in writing.

If this charge is not a permitted payment under the 2019 Act, I must ask that it be returned to me promptly. The charging of a prohibited payment is a civil offence with a fine of up to £5,000 for a first breach.

I am happy to discuss this further and hope we can resolve the matter simply. Please respond within 14 days.

Yours sincerely,

[Your name]

···
Draft only. Not legal advice. Accqui · accqui.com`,
  },
  {
    id: "deposit-unprotected",
    label: "Deposit not protected",
    accentClass: "ll-chip--lime",
    letter: `[Your name]
[Your address]
[Your email]

${TODAY}

Dear [Landlord / Agent name],

Re: Tenancy deposit protection, [property address]

I am writing regarding my tenancy deposit of £[amount], paid on [date] at the commencement of my tenancy at the above address.

Under Section 213 of the Housing Act 2004, a landlord who receives a tenancy deposit in connection with an assured shorthold tenancy must protect it in a government-approved scheme within 30 days of receiving it, and must provide the tenant with Prescribed Information about the scheme.

I have not received any Prescribed Information, and I am unable to locate my deposit in any of the three government-approved schemes (DPS, TDS, or mydeposits). I would be grateful if you could confirm in writing within 14 days:

1. The name of the scheme in which my deposit is protected
2. My deposit protection reference number
3. A copy of the Prescribed Information as required by the relevant regulations

If the deposit has not been protected, I ask that you arrange protection immediately and provide the required information. A landlord who fails to protect a deposit, or to provide Prescribed Information, may be ordered by a court to pay between one and three times the deposit amount in compensation, and may be unable to serve a valid Section 21 notice.

I raise this matter in good faith and hope it can be resolved simply.

Yours sincerely,

[Your name]

···
Draft only. Not legal advice. Accqui · accqui.com`,
  },
];

/* ─── Speed constants ──────────────────────────────────────────── */

const CHARS_PER_TICK = 2; // characters added per interval
const TICK_MS = 14; // interval ms — feels ~140 wpm

/* ─── Ease preset ──────────────────────────────────────────────── */

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/* ══════════════════════════════════════════════════════════════════
   LETTERS LAB
══════════════════════════════════════════════════════════════════ */

type CopyStatus = "idle" | "copied" | "failed";

export function LettersLab() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle");
  const reducedMotion = useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );

  // Refs for the typewriter — zero React state inside the tick
  const textNodeRef = useRef<HTMLPreElement | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rafRef = useRef<number | null>(null);
  const indexRef = useRef(0);
  const targetRef = useRef("");
  const caretRef = useRef<HTMLSpanElement | null>(null);
  // Ref used by screen-reader live region — updated once on letter completion
  const srLiveRef = useRef<HTMLSpanElement | null>(null);

  /* Cleanup interval and any pending rAF on unmount */
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
    };
  }, []);

  /* Start / restart typewriter when a chip is selected */
  const startTypewriter = useCallback(
    (letter: string) => {
      // Clear any running interval
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }

      targetRef.current = letter;
      indexRef.current = 0;

      const node = textNodeRef.current;
      if (!node) return;

      if (reducedMotion) {
        // Show full letter instantly; announce to screen readers
        node.textContent = letter;
        if (caretRef.current) caretRef.current.style.display = "none";
        if (srLiveRef.current) srLiveRef.current.textContent = letter;
        return;
      }

      node.textContent = "";
      if (caretRef.current) caretRef.current.style.display = "inline-block";

      // Start interval — only manipulates refs/DOM, no setState in tick
      intervalRef.current = setInterval(() => {
        const target = targetRef.current;
        const idx = indexRef.current;

        if (idx >= target.length) {
          if (intervalRef.current !== null) clearInterval(intervalRef.current);
          intervalRef.current = null;
          if (caretRef.current) caretRef.current.style.display = "none";
          // Announce complete letter to screen readers once typing is done
          if (srLiveRef.current) srLiveRef.current.textContent = target;
          return;
        }

        const nextIdx = Math.min(idx + CHARS_PER_TICK, target.length);
        indexRef.current = nextIdx;
        if (textNodeRef.current) {
          textNodeRef.current.textContent = target.slice(0, nextIdx);
        }
      }, TICK_MS);
    },
    [reducedMotion],
  );

  const handleChipClick = useCallback(
    (problem: Problem) => {
      setSent(false);
      setCopyStatus("idle");
      // Stop any in-flight typing immediately
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      targetRef.current = problem.letter;
      if (problem.id === selectedId) {
        // Same chip re-clicked: the <pre> stays mounted (same AnimatePresence
        // key), so attachPre won't re-fire — restart directly on next frame.
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          startTypewriter(problem.letter);
        });
      } else {
        // New panel: AnimatePresence mode="wait" mounts the new <pre> only
        // after the exit animation completes, so a next-frame rAF would find
        // textNodeRef null and bail (letter stayed blank forever). Typing is
        // instead started by attachPre the moment the node mounts.
        setSelectedId(problem.id);
      }
    },
    [selectedId, startTypewriter],
  );

  /* Ref callback on the letter <pre> — fires when the node mounts, which
     with AnimatePresence mode="wait" is the earliest safe moment to type */
  const attachPre = useCallback(
    (node: HTMLPreElement | null) => {
      textNodeRef.current = node;
      if (node && targetRef.current) startTypewriter(targetRef.current);
    },
    [startTypewriter],
  );

  const handleSend = useCallback(() => {
    if (!selectedId) return;
    // Clear any in-progress typing; show full letter
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (textNodeRef.current && targetRef.current) {
      textNodeRef.current.textContent = targetRef.current;
    }
    if (caretRef.current) caretRef.current.style.display = "none";
    // Announce full letter to screen readers if Send pressed mid-type
    if (srLiveRef.current && targetRef.current) {
      srLiveRef.current.textContent = targetRef.current;
    }
    setSent(true);
  }, [selectedId]);

  /* Copy the letter's plain text — sourced from the same PROBLEMS data the
     typewriter renders, so copying mid-type still yields the whole letter.
     Clipboard access happens here in the handler, never in render. */
  const handleCopy = useCallback(async () => {
    const problem = PROBLEMS.find((p) => p.id === selectedId);
    if (!problem) return;
    try {
      // Clipboard API is absent on http / older browsers — fall through
      // to the honest select-the-text hint rather than failing silently.
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(problem.letter);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }, [selectedId]);

  const selectedProblem = PROBLEMS.find((p) => p.id === selectedId) ?? null;

  return (
    <MotionConfig reducedMotion="user">
    {/* Phase 5 audit fix (WCAG 2.4.6): section is now a named landmark
        via aria-labelledby pointing to its h2. AT users navigating by
        section now hear "The drafter — letters lab" instead of an
        anonymous region. */}
    <section
      id="letters"
      className="play-letters play-section"
      aria-labelledby="letters-heading"
      /* Clear the fixed 64px sticky nav when jumped to via /#letters
         (or the Toolkit roadmap card). Inline scroll-margin-top, no
         token exists for nav height yet. */
      style={{ scrollMarginTop: "80px" }}
    >
      {/* SR-only live region — updated once on letter completion, not every tick */}
      <span
        ref={srLiveRef}
        aria-live="polite"
        aria-atomic="true"
        className="ll-sr-only"
      />
      {/* ── Section head ─────────────────────────────────────── */}
      <div className="ll-head">
        <span className="play-eyebrow play-eyebrow--numbered" data-num="04">
          Concept preview · Letters
        </span>
        <h2 id="letters-heading" className="play-h2 ll-heading">
          Pick a problem.
          <br />
          <span className="ll-heading-accent">Watch the letter write itself.</span>
        </h2>
        <p className="ll-lede">
          Letters that get read, because they are calm, structured, and cite the right
          law. Choose a situation below and we&apos;ll draft your opening move.
        </p>
        {/* The gift — quiet, confident, no strings */}
        <p className="ll-gift">
          This interactive reference preview lives only on the homepage while the
          standalone Letters product remains dormant. Copy, adapt and review any
          draft carefully before sending it.
        </p>
      </div>

      {/* ── Problem chips ─────────────────────────────────────── */}
      <div className="ll-chips" role="group" aria-label="Select a rental problem">
        {PROBLEMS.map((p) => (
          <button
            key={p.id}
            className={`ll-chip ${p.accentClass} ${selectedId === p.id ? "ll-chip--active" : ""}`}
            onClick={() => handleChipClick(p)}
            aria-pressed={selectedId === p.id}
            type="button"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* ── Letter stage ─────────────────────────────────────── */}
      <AnimatePresence mode="wait">
        {!selectedId ? (
          <motion.div
            key="placeholder"
            className="ll-placeholder"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: EASE_OUT }}
          >
            <div className="ll-placeholder-inner">
              <div className="ll-placeholder-icon" aria-hidden="true">
                <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                  <rect
                    x="6"
                    y="8"
                    width="28"
                    height="24"
                    rx="3"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                  <line
                    x1="11"
                    y1="15"
                    x2="29"
                    y2="15"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <line
                    x1="11"
                    y1="20"
                    x2="29"
                    y2="20"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <line
                    x1="11"
                    y1="25"
                    x2="21"
                    y2="25"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
              <p className="ll-placeholder-text">
                Choose a situation above to see your draft letter
              </p>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key={selectedId}
            className="ll-letter-wrap"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.38, ease: EASE_OUT }}
          >
            {/* Paper document */}
            <div className="ll-paper">
              {/* Letterhead */}
              <div className="ll-letterhead">
                <div className="ll-letterhead-brand">
                  <Logo variant="wordmark" size="xs" asLink={false} className="ll-letterhead-wordmark" />
                  <span className="ll-letterhead-sub">Letter drafter · tool 02</span>
                </div>
                <div className="ll-letterhead-badge">
                  <span className="ll-letterhead-chip">Draft · not legal advice</span>
                </div>
              </div>

              {/* Divider */}
              <div className="ll-rule" />

              {/* Problem label */}
              <div className="ll-problem-label">
                <span
                  className={`ll-problem-pill ${selectedProblem?.accentClass ?? ""}`}
                >
                  {selectedProblem?.label}
                </span>
              </div>

              {/* Letter body — written to by typewriter via DOM ref */}
              <div className="ll-body-wrap">
                <pre
                  ref={attachPre}
                  className="ll-body-text"
                  aria-label="Letter draft"
                />
                {/* Blinking caret — toggled via style.display in handlers */}
                <span
                  ref={caretRef}
                  className="ll-caret"
                  aria-hidden="true"
                  style={{ display: "none" }}
                />
              </div>

              {/* Copy affordance — lives on the letter itself */}
              <div className="ll-paper-foot">
                <button
                  type="button"
                  className="ll-copy-btn"
                  onClick={handleCopy}
                >
                  Copy this letter
                </button>
                {/* role=status announces copy outcome to screen readers */}
                <span
                  className={`ll-copy-status ${
                    copyStatus === "copied"
                      ? "ll-copy-status--ok"
                      : copyStatus === "failed"
                        ? "ll-copy-status--err"
                        : ""
                  }`}
                  role="status"
                >
                  {copyStatus === "copied" &&
                    "Copied. Adapt it and send it from your own email."}
                  {copyStatus === "failed" &&
                    "Copying didn't work in this browser. Select the letter text above and copy it by hand."}
                </span>
              </div>
            </div>

            {/* Action row */}
            <div className="ll-actions">
              <AnimatePresence mode="wait">
                {!sent ? (
                  <motion.button
                    key="send-btn"
                    className="ll-send-btn play-btn play-btn-primary"
                    onClick={handleSend}
                    type="button"
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    transition={{ duration: 0.25, ease: EASE_OUT }}
                    whileHover={{ scale: 1.04 }}
                    whileTap={{ scale: 0.97 }}
                  >
                    <span>Finish draft</span>
                    <motion.span
                      className="ll-send-plane"
                      aria-hidden="true"
                      initial={{ x: 0, rotate: 0 }}
                      whileHover={{ x: 4, rotate: -15 }}
                      transition={{ type: "spring", stiffness: 400, damping: 20 }}
                    >
                      ✈
                    </motion.span>
                  </motion.button>
                ) : (
                  <motion.div
                    key="sent-confirm"
                    className="ll-sent-confirm"
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.3, ease: EASE_OUT }}
                  >
                    <motion.span
                      className="ll-sent-plane"
                      initial={{ x: 0, y: 0, rotate: -30, opacity: 1 }}
                      animate={{ x: 60, y: -24, rotate: -30, opacity: 0 }}
                      transition={{ duration: 0.55, ease: [0.36, 0, 0.66, -0.56] }}
                      aria-hidden="true"
                    >
                      ✈
                    </motion.span>
                    <span className="ll-sent-text">
                      Draft ready. Copy, adapt, and send on your terms.
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Truth-review parity with the move-in demo: name what is
                  simulated and what is real */}
              <p className="ll-preview-note">
                This is a preview of the letters tool, but the letters themselves are
                real, and yours.
              </p>

              <p className="ll-disclaimer">
                A drafting tool, not legal advice. Every tenancy is different, so always
                check your specific situation before sending.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
    </MotionConfig>
  );
}
