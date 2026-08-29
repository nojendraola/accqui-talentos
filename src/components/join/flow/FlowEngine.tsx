"use client";

// FlowEngine — the one-question-per-screen orchestrator for /join/apply.
//
// Owns: bootstrap/resume, the structured `basics` object (+ debounced
// saveDraft), the candidate-answers hook, OTP verification state, screen
// navigation (by stable id, not index, so conditional reveals never
// mis-point), validation, auto-advance, the slim progress bar, and submit.
//
// Persistence is UNCHANGED from the old wizard — same saveDraft / useApplication
// Answers / submitApplication / OTP actions. We only changed presentation.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "motion/react";
import { Logo } from "@/components/ui/Logo";
import { VoiceConsentProvider } from "@/components/join/VoiceConsentContext";
import { useApplicationAnswers } from "@/hooks/useApplicationAnswers";
import { writeArray } from "@/components/join/types";
import type { AnswerMap } from "@/components/join/types";
import { saveDraft, getDraft } from "@/app/join/apply/draft-actions";
import { submitApplication } from "@/app/join/apply/actions";
import {
  SCREENS,
  visibleScreens,
  resumeIndex,
  screenError,
  type ScreenConfig,
} from "./screens";
import { ScreenRenderer, type BasicsState } from "./ScreenRenderer";
import { InterstitialScreen } from "./InterstitialScreen";

const LS_KEY = "accqui_talentos_draft_applicant_id";

// Shown wherever a failed basics save blocks or warns — one string so the
// validate gate and the inline banner never disagree.
const SAVE_BLOCK_MSG =
  "We couldn't save your progress. Check your connection and try again.";

const EMPTY_BASICS: BasicsState = {
  full_name: "", email: "", phone: "", country: "", state: "", city: "",
  university: "", role_interests: [], role_other: "",
  linkedin_url: "", portfolio_url: "", github_url: "", twitter_url: "",
  availability: "",
};

export function ApplicationFlow() {
  return (
    <VoiceConsentProvider>
      <FlowEngine />
    </VoiceConsentProvider>
  );
}

function FlowEngine() {
  const router = useRouter();
  const reducedMotion = useReducedMotion();

  // A11y: move focus to each new question heading on step change so keyboard /
  // screen-reader users land on the new screen instead of the now-unmounted
  // Continue button. Skipped on first mount so we don't steal focus on load.
  // The ref callback fires on the real mount, which — with AnimatePresence
  // mode="wait" — is after the previous screen's exit, so timing is correct.
  const firstScreenRef = useRef(true);
  useEffect(() => {
    firstScreenRef.current = false;
  }, []);
  const focusQuestionHeading = useCallback((node: HTMLHeadingElement | null) => {
    if (node && !firstScreenRef.current) node.focus();
  }, []);

  const [applicantId, setApplicantId] = useState<string | null>(null);
  const [basics, setBasics] = useState<BasicsState>(EMPTY_BASICS);
  // True after the latest saveDraft failed (rejection included). While set
  // with no applicantId, the email screen blocks advancing — otherwise the
  // user can finish the whole flow with nothing persisted.
  const [basicsSaveError, setBasicsSaveError] = useState(false);
  // Set when the entered email already has a SUBMITTED application. Distinct
  // from basicsSaveError (a transient save failure): this is a hard block that
  // retrying won't clear, so it shows its own message and no "Try again".
  const [basicsBlockMsg, setBasicsBlockMsg] = useState<string | null>(null);
  const [bootstrapped, setBootstrapped] = useState(false);
  const [currentId, setCurrentId] = useState<string>(SCREENS[0].id);
  const [error, setError] = useState<string | null>(null);
  const [direction, setDirection] = useState(1);

  // OTP
  const [emailVerified, setEmailVerified] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);

  // Submit
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { answers, setAnswer, saving, flushNow } = useApplicationAnswers(applicantId);

  // Merged answer map (candidate answers + basics-as-strings) — what
  // showIf / validate / resumeIndex all read.
  const merged: AnswerMap = useMemo(() => ({
    ...answers,
    full_name: basics.full_name,
    email: basics.email,
    // Phone lives in basics (applicants.phone) but the phone screen now has a
    // validate() gate, so it must be readable in the merged map like name.
    phone: basics.phone,
    role_interests: writeArray(basics.role_interests),
    availability: basics.availability,
    university: basics.university,
    country: basics.country,
    state: basics.state,
    city: basics.city,
  }), [answers, basics]);
  const mergedRef = useRef(merged);
  useEffect(() => { mergedRef.current = merged; }, [merged]);

  const visible = useMemo(() => visibleScreens(merged), [merged]);
  const currentIndex = Math.max(0, visible.findIndex((s) => s.id === currentId));
  const current: ScreenConfig = visible[currentIndex] ?? visible[0];
  // Monotonic progress: answering "yes" to ever_rented grows the visible
  // denominator, which used to make the bar visibly retreat mid-flow —
  // punishing exactly the honest answers the research wants. The bar may
  // pause; it never goes backwards. (Going Back holds rather than rewinds,
  // Linear-style.) Implemented with React's sanctioned adjust-state-during-
  // render pattern — the guarded set runs only when the high-water mark
  // actually rises.
  const rawProgress =
    visible.length > 1 ? (currentIndex + 1) / visible.length : 0;
  const [maxProgress, setMaxProgress] = useState(0);
  if (rawProgress > maxProgress) setMaxProgress(rawProgress);
  const progress = Math.max(rawProgress, maxProgress);

  // ── Debounced saveDraft for basics ──────────────────────────────────────
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applicantIdRef = useRef<string | null>(null);
  useEffect(() => { applicantIdRef.current = applicantId; }, [applicantId]);

  const persistBasics = useCallback((b: BasicsState) => {
    if (!b.full_name || !b.email) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        const res = await saveDraft(applicantIdRef.current, {
          full_name: b.full_name,
          email: b.email,
          phone: b.phone,
          country: b.country,
          state: b.state,
          city: b.city,
          university: b.university,
          role_interests: b.role_interests,
          role_other: b.role_other,
          linkedin_url: b.linkedin_url,
          portfolio_url: b.portfolio_url,
          github_url: b.github_url,
          twitter_url: b.twitter_url,
          availability: b.availability,
          source: typeof window !== "undefined" ? document.referrer || "direct" : null,
        });
        if (!res.ok) {
          if (res.code === "already_applied") {
            setBasicsBlockMsg(res.error);
            setBasicsSaveError(false);
          } else {
            setBasicsSaveError(true);
          }
          return;
        }
        setBasicsSaveError(false);
        setBasicsBlockMsg(null);
        if (!applicantIdRef.current) {
          setApplicantId(res.id);
          if (typeof window !== "undefined") localStorage.setItem(LS_KEY, res.id);
        }
      } catch (err) {
        // Server action unreachable (offline / deploy) — surface, don't drop.
        console.error("[flow] saveDraft threw:", err);
        setBasicsSaveError(true);
      }
    }, 600);
  }, []);

  // Manual retry for the inline save-failure banner.
  const basicsRef = useRef(basics);
  useEffect(() => { basicsRef.current = basics; }, [basics]);
  const retryBasicsSave = useCallback(() => {
    persistBasics(basicsRef.current);
  }, [persistBasics]);

  const setBasic = useCallback((patch: Partial<BasicsState>) => {
    setBasics((prev) => {
      const next = { ...prev, ...patch };
      persistBasics(next);
      return next;
    });
    if (error) setError(null);
  }, [persistBasics, error]);

  // ── Bootstrap / resume ──────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let existingId: string | null =
        typeof window !== "undefined" ? localStorage.getItem(LS_KEY) : null;
      if (!existingId) {
        try {
          const { findDraftForCurrentUser } = await import("@/app/join/apply/draft-actions");
          existingId = await findDraftForCurrentUser();
          if (existingId && typeof window !== "undefined") localStorage.setItem(LS_KEY, existingId);
        } catch { /* ignore */ }
      }
      if (existingId) {
        const draft = await getDraft(existingId);
        if (!cancelled && draft?.basics) {
          const b = draft.basics;
          const loadedBasics: BasicsState = {
            full_name: b.full_name ?? "", email: b.email ?? "",
            phone: b.phone ?? "",
            country: b.country ?? "", state: b.state ?? "", city: b.city ?? "",
            university: b.university ?? "",
            role_interests: b.role_interests ?? [], role_other: b.role_other ?? "",
            linkedin_url: b.linkedin_url ?? "", portfolio_url: b.portfolio_url ?? "",
            github_url: b.github_url ?? "", twitter_url: b.twitter_url ?? "",
            availability: b.availability ?? "",
          };
          setApplicantId(existingId);
          setBasics(loadedBasics);
          let verified = false;
          if (b.email_verified_at && b.email) {
            verified = true;
            setEmailVerified(true);
            setVerifiedEmail(b.email.toLowerCase());
          }
          // Resume at first unanswered required screen, using a merged map.
          const mergedLoaded: AnswerMap = {
            ...(draft.answers ?? {}),
            full_name: loadedBasics.full_name, email: loadedBasics.email,
            // Required phone: resumeIndex must see the saved value so a
            // returning applicant isn't stopped on an already-filled screen.
            phone: loadedBasics.phone,
            role_interests: writeArray(loadedBasics.role_interests),
            availability: loadedBasics.availability, university: loadedBasics.university,
            country: loadedBasics.country, state: loadedBasics.state, city: loadedBasics.city,
          };
          // Email screen requires verification — if not verified, resume there.
          const vis = visibleScreens(mergedLoaded);
          let idx = resumeIndex(mergedLoaded);
          if (!verified) {
            const emailIdx = vis.findIndex((s) => s.id === "email");
            if (emailIdx >= 0) idx = Math.min(idx, emailIdx);
          }
          if (!cancelled) setCurrentId(vis[idx]?.id ?? SCREENS[0].id);
        } else if (!cancelled) {
          if (typeof window !== "undefined") localStorage.removeItem(LS_KEY);
        }
      }
      if (!cancelled) setBootstrapped(true);
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Navigation ──────────────────────────────────────────────────────────
  const validateCurrent = useCallback((): string | null => {
    const s = current;
    if (s.kind === "email-otp") {
      // Name now lives on this opening card too (merged in), so it's gated here.
      if ((basics.full_name ?? "").trim().length < 2)
        return "Your name, please. At least two characters.";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(basics.email))
        return "Enter a valid email address.";
      if (!(emailVerified && verifiedEmail === basics.email.trim().toLowerCase()))
        return "Please verify your email. We sent a 6-digit code.";
      // No applicantId after a failed save ⇒ nothing is persisted yet.
      // Hold the user here instead of letting them answer into the void.
      if (basicsBlockMsg) return basicsBlockMsg;
      if (!applicantId && basicsSaveError) return SAVE_BLOCK_MSG;
      return null;
    }
    // Regular screens AND grouped screens both route through screenError, so a
    // group's Continue is blocked until every sub-field validates.
    return screenError(s, mergedRef.current);
  }, [current, basics.full_name, basics.email, emailVerified, verifiedEmail, applicantId, basicsSaveError, basicsBlockMsg]);

  const nextIdAfter = useCallback((id: string): string | null => {
    const vis = visibleScreens(mergedRef.current);
    const i = vis.findIndex((s) => s.id === id);
    return i >= 0 && i + 1 < vis.length ? vis[i + 1].id : null;
  }, []);

  const prevIdBefore = useCallback((id: string): string | null => {
    const vis = visibleScreens(mergedRef.current);
    const i = vis.findIndex((s) => s.id === id);
    return i > 0 ? vis[i - 1].id : null;
  }, []);

  const goNext = useCallback(() => {
    const err = validateCurrent();
    if (err) { setError(err); return; }
    setError(null);
    const nid = nextIdAfter(currentId);
    if (nid) { setDirection(1); setCurrentId(nid); }
  }, [validateCurrent, nextIdAfter, currentId]);

  const goBack = useCallback(() => {
    setError(null);
    const pid = prevIdBefore(currentId);
    if (pid) { setDirection(-1); setCurrentId(pid); }
  }, [prevIdBefore, currentId]);

  // Auto-advance after a short beat so the selection animation reads.
  const autoAdvanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onAutoAdvance = useCallback(() => {
    if (autoAdvanceTimer.current) clearTimeout(autoAdvanceTimer.current);
    autoAdvanceTimer.current = setTimeout(() => {
      // Recompute against fresh answers (the set may have revealed a follow-up).
      const err = validateCurrent();
      if (err) return;
      const nid = nextIdAfter(currentId);
      if (nid) { setDirection(1); setCurrentId(nid); }
    }, reducedMotion ? 0 : 260);
  }, [validateCurrent, nextIdAfter, currentId, reducedMotion]);

  // Skip the required CV (escape hatch surfaced by UploadField only once the
  // applicant has tried and it isn't working). Mark cv_present="skipped" so the
  // nonEmpty gate passes AND the admin can see no CV was attached, then advance.
  // We deliberately bypass validateCurrent — we just satisfied the gate here.
  const skipCv = useCallback(() => {
    // CV now shares the final card with the Why + consent gate. Overlay
    // cv_present as satisfied and re-check the whole card before advancing —
    // skipping the upload must NOT bypass the other required fields on the card
    // (most importantly the GDPR consent box). On a CV-only card this still
    // advances immediately, since nothing else is left to validate.
    const err = screenError(current, { ...mergedRef.current, cv_present: "skipped" });
    if (err) { setError(err); return; }
    setAnswer("cv_present", "skipped", current.legacyStep);
    setError(null);
    const nid = nextIdAfter(currentId);
    if (nid) { setDirection(1); setCurrentId(nid); }
  }, [current, setAnswer, nextIdAfter, currentId]);

  // ── OTP callbacks ───────────────────────────────────────────────────────
  const onRequestOtp = useCallback(async (email: string) => {
    const fd = new FormData(); fd.set("email", email);
    const { sendVerificationOtpAction } = await import("@/app/join/apply/otp-actions");
    return sendVerificationOtpAction(fd);
  }, []);
  const onVerifyOtp = useCallback(async (email: string, code: string) => {
    const fd = new FormData(); fd.set("email", email); fd.set("code", code);
    const { verifyOtpAction } = await import("@/app/join/apply/otp-actions");
    const r = await verifyOtpAction(fd);
    if (r.verified) { setEmailVerified(true); setVerifiedEmail(email.toLowerCase()); }
    return r;
  }, []);
  const onVerifiedChange = useCallback((v: boolean) => {
    setEmailVerified(v);
    if (!v) setVerifiedEmail(null);
  }, []);

  // ── Submit ──────────────────────────────────────────────────────────────
  const handleSubmit = useCallback(async () => {
    if (submitting) return;
    if (!applicantId) {
      // No draft row exists — nothing has been stored server-side. Don't
      // claim otherwise.
      setSubmitError(
        "Your answers haven't been saved to our servers yet. They only exist in this tab. " +
        "Check your connection, go back to the email step, and use “Try again” before submitting. " +
        "Don't refresh or close this tab.",
      );
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Hard gate: once submitApplication flips draft=false, queued answers
      // become unwritable (saveAnswers rejects non-drafts). Never promote
      // while the queue holds undrained rows.
      const drained = await flushNow();
      if (!drained) {
        setSubmitError(
          "Some of your answers haven't reached our servers yet. Nothing has been sent. " +
          "Check your connection and press submit again; your typing is safe in this tab until then.",
        );
        setSubmitting(false);
        return;
      }
      const res = await submitApplication(applicantId);
      if (res.ok) {
        if (typeof window !== "undefined") {
          // Hand the just-submitted id to the submitted page (for the optional
          // post-submission reflection), THEN clear the draft capability key.
          // sessionStorage, not the URL — the id is the draft write-capability.
          try { sessionStorage.setItem("accqui_post_submit_aid", applicantId); } catch { /* ignore */ }
          localStorage.removeItem(LS_KEY);
        }
        router.push("/join/apply/submitted");
      } else {
        setSubmitError(res.error ?? "Something went wrong. Please try again.");
        setSubmitting(false);
      }
    } catch (err) {
      console.error("[flow] submit threw:", err);
      setSubmitError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setSubmitting(false);
    }
  }, [submitting, applicantId, flushNow, router]);

  // ── Cmd/Ctrl+Enter advances ───────────────────────────────────────────
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        if (current.kind === "submit") handleSubmit();
        else if (current.kind === "interstitial") goNext();
        else goNext();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [current.kind, goNext, handleSubmit]);

  if (!bootstrapped) {
    return <BootstrapScreen />;
  }

  const variants = {
    enter: (dir: number) => ({ opacity: 0, x: reducedMotion ? 0 : dir * 24 }),
    center: { opacity: 1, x: 0 },
    exit: (dir: number) => ({ opacity: 0, x: reducedMotion ? 0 : dir * -24 }),
  };

  const isInterstitial = current.kind === "interstitial";
  const isSubmit = current.kind === "submit";
  // Which kinds auto-advance (no Continue button shown unless they want it)?
  const usesContinue = !isInterstitial;
  const optional = !!current.optional;

  return (
    <MotionConfig reducedMotion={reducedMotion ? "always" : "never"}>
      <div className="dsgn-play">
        <a href="#flow-main" className="play-skip">Skip to content</a>
        <div className="play-flow">
          {/* Floating chrome: Back-pill + Saved (left) · logo (centre) ·
              spacer (right, keeps the logo truly centred via the 3-col grid) */}
          <div className="play-flow__top">
            <div className="play-flow__top-row">
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <button
                  type="button"
                  className="play-flow__back"
                  onClick={goBack}
                  disabled={currentIndex === 0}
                  aria-label="Back"
                >
                  <span className="play-flow__back__arrow" aria-hidden="true">‹</span>
                  Back
                </button>
                <SaveDot saving={basicsSaveError ? "error" : saving} />
              </div>
              <Logo variant="lockup" size="sm" href="/" ariaLabel="Accqui, home" hideMark={false} />
              <div aria-hidden="true" />
            </div>
            <div
              className="play-flow__progress"
              role="progressbar"
              aria-label={`Application progress: ${current.chapter}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
            >
              <div className="play-flow__progress-fill" style={{ width: `${Math.max(4, progress * 100)}%` }} />
            </div>
          </div>

          <main id="flow-main" className="play-flow__main">
            <div className="play-flow__col">
              <AnimatePresence mode="wait" custom={direction}>
                <motion.div
                  key={current.id}
                  className="play-flow__screen"
                  custom={direction}
                  variants={variants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.16, 1, 0.3, 1] }}
                >
                  {isInterstitial ? (
                    <InterstitialScreen screen={current} onContinue={goNext} />
                  ) : isSubmit ? (
                    <SubmitScreen
                      submitting={submitting}
                      submitError={submitError}
                      onSubmit={handleSubmit}
                    />
                  ) : (
                    <>
                      <h2
                        id="flow-question"
                        className="play-flow__heading"
                        tabIndex={-1}
                        ref={focusQuestionHeading}
                        style={{ outline: "none" }}
                      >
                        {current.heading}
                      </h2>
                      <div className="play-flow__card">
                        <ScreenRenderer
                          screen={current}
                          answers={answers}
                          setAnswer={setAnswer}
                          basics={basics}
                          setBasic={setBasic}
                          applicantId={applicantId}
                          merged={merged}
                          onAutoAdvance={onAutoAdvance}
                          onFileSkip={skipCv}
                          emailVerified={emailVerified && verifiedEmail === basics.email.trim().toLowerCase()}
                          onRequestOtp={onRequestOtp}
                          onVerifyOtp={onVerifyOtp}
                          onVerifiedChange={onVerifiedChange}
                        />
                      </div>
                      {/* Tinted ⓘ info box BELOW the card — the reference's
                          signature helper pattern. */}
                      {current.helper ? (
                        <p className="play-flow__helper">
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                            <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
                            <path d="M8 7.2v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                            <circle cx="8" cy="4.8" r="0.9" fill="currentColor" />
                          </svg>
                          <span>{current.helper}</span>
                        </p>
                      ) : null}
                      {/* Persistent save-failure banner with a retry — shown
                          as soon as a basics save fails, not just on Continue.
                          The validate gate returns the same string, so skip
                          the plain error line when both would render. */}
                      {basicsBlockMsg ? (
                        <p className="play-flow__error" role="alert">
                          {basicsBlockMsg}
                        </p>
                      ) : basicsSaveError ? (
                        <p className="play-flow__error" role="alert">
                          {SAVE_BLOCK_MSG}{" "}
                          <button
                            type="button"
                            onClick={retryBasicsSave}
                            style={{
                              background: "none", border: 0, padding: 0,
                              font: "inherit", color: "inherit",
                              fontWeight: 600, textDecoration: "underline",
                              cursor: "pointer",
                            }}
                          >
                            Try again
                          </button>
                        </p>
                      ) : null}
                      {error && error !== basicsBlockMsg && !(basicsSaveError && error === SAVE_BLOCK_MSG) ? (
                        <p className="play-flow__error" role="alert">{error}</p>
                      ) : null}
                      {usesContinue ? (
                        <div className="play-flow__cta-row">
                          <button type="button" className="play-flow__cta" onClick={goNext}>
                            Continue
                            <span className="play-flow__cta__arrow" aria-hidden="true">→</span>
                          </button>
                          {optional ? (
                            <button type="button" className="play-flow__skip" onClick={goNext}>
                              Skip this one
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </main>
        </div>
      </div>
    </MotionConfig>
  );
}

// ── Submit (terminal) ──────────────────────────────────────────────────────
function SubmitScreen({
  submitting, submitError, onSubmit,
}: { submitting: boolean; submitError: string | null; onSubmit: () => void }) {
  return (
    <div className="play-flow__interstitial">
      <div className="play-flow__ix-emoji" aria-hidden="true">🎉</div>
      <h2 className="play-flow__ix-title">Ready when you are.</h2>
      <p className="play-flow__ix-body">
        That&apos;s everything. Send it our way and we&apos;ll read every word.
      </p>
      <button
        type="button"
        className="play-flow__cta"
        onClick={onSubmit}
        disabled={submitting}
        autoFocus
      >
        {submitting ? "Sending…" : "Send my application"}
        {!submitting && <span className="play-flow__cta__arrow" aria-hidden="true">→</span>}
      </button>
      {submitError ? (
        <p className="play-flow__error" role="alert" style={{ textAlign: "left" }}>{submitError}</p>
      ) : null}
    </div>
  );
}

// ── Save label — quiet sentence-case text beside the Back pill ────────────
function SaveDot({ saving }: { saving: "idle" | "saving" | "saved" | "error" }) {
  const label =
    saving === "saving" ? "Saving…" : saving === "saved" ? "Saved" : saving === "error" ? "Save failed" : "";
  return (
    <span
      aria-live="polite"
      style={{
        fontFamily: "var(--flow-display, var(--font-sans))",
        fontSize: 13,
        fontWeight: 500,
        color: saving === "error" ? "var(--error)" : "var(--muted)",
      }}
    >
      {label}
    </span>
  );
}

function BootstrapScreen() {
  return (
    <div className="dsgn-play">
      <div className="play-flow" style={{ alignItems: "center", justifyContent: "center", minHeight: "100vh", display: "flex" }}>
        <span className="play-bootstrap-dot" aria-label="Loading" style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--blue)" }} />
      </div>
    </div>
  );
}
