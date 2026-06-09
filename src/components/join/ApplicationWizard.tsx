"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "motion/react";
import { StepProgress } from "./StepProgress";
import { Step1BasicInfo, type BasicInfoData } from "./Step1BasicInfo";
import { Step2AboutYou } from "./Step2AboutYou";
import { Step3Built } from "./Step3Built";
import { Step4Renting } from "./Step4Renting";
import { Step5MoveIn } from "./Step5MoveIn";
import { Step6Community } from "./Step6Community";
import { VoiceConsentProvider } from "./VoiceConsentContext";
import { TOTAL_STEPS } from "./steps";
import { useApplicationAnswers } from "@/hooks/useApplicationAnswers";
import { submitApplication } from "@/app/join/apply/actions";
import { saveDraft, getDraft } from "@/app/join/apply/draft-actions";
import type { StepProps } from "./types";

// Local-storage key for the in-flight draft applicant id (so the user can
// close the tab and resume on the same device). Cross-device resume is via
// the /portal magic link once they've submitted.
const LS_KEY = "accqui_talentos_draft_applicant_id";

type SaveStatus = "idle" | "saving" | "saved" | "error";

// Bootstrap loading screen — pulsing dot + delayed message for slow
// connections (only visible after 800ms so fast loads are seamless).
function BootstrapScreen() {
  const [showMessage, setShowMessage] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setShowMessage(true), 800);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="dsgn-play">
      <a href="#main" className="play-skip">Skip to content</a>
      <main
        id="main"
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 20,
          padding: "20px",
        }}
      >
        <h1
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            padding: 0,
            margin: -1,
            overflow: "hidden",
            clip: "rect(0,0,0,0)",
            whiteSpace: "nowrap",
            border: 0,
          }}
        >
          Apply to join Accqui
        </h1>

        {/* Pulsing dot */}
        <span className="play-bootstrap-dot" aria-hidden="true" />

        {/* Message only appears on slow connections */}
        <motion.p
          aria-live="polite"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: showMessage ? 1 : 0, y: showMessage ? 0 : 4 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
          style={{
            fontSize: 13,
            color: "var(--muted)",
            letterSpacing: "0.01em",
          }}
        >
          Setting up your form…
        </motion.p>
      </main>
    </div>
  );
}

export function ApplicationWizard() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [prevStep, setPrevStep] = useState(1);
  const [applicantId, setApplicantId] = useState<string | null>(null);
  const [initial, setInitial] = useState<Partial<BasicInfoData>>({});
  const [saving, setSaving] = useState<SaveStatus>("idle");
  const [bootstrapped, setBootstrapped] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // OTP email verification — emailVerified is true only when verifiedEmail
  // matches the email currently in Step 1. On email edit, Step 1 calls
  // onVerifiedChange(false), which resets both. On bootstrap, we hydrate
  // from the draft row's email_verified_at.
  const [emailVerified, setEmailVerified] = useState(false);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const reducedMotion = useReducedMotion();

  // Steps 2–6 answers (candidate_answers, key/value, autosaved).
  const { answers, setAnswer, saving: answersSaving, flushNow } =
    useApplicationAnswers(applicantId);

  // ---------- Bootstrap: resume an existing draft if present ----------
  //
  // Resume priority:
  //   1. localStorage — fastest path; works for anonymous users coming back
  //      on the same device.
  //   2. Signed-in user's most recent draft (by user_id OR email match) —
  //      cross-device resume after they sign in with their temp password.
  //      OTP success stamps user_id on the draft, so this lookup just works.
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      let existingId: string | null =
        typeof window !== "undefined" ? localStorage.getItem(LS_KEY) : null;
      // Cross-device resume — only when localStorage didn't already have an id.
      if (!existingId) {
        try {
          const { findDraftForCurrentUser } = await import(
            "@/app/join/apply/draft-actions"
          );
          existingId = await findDraftForCurrentUser();
          if (existingId && typeof window !== "undefined") {
            // Cache it so subsequent autosaves write to the same row.
            localStorage.setItem(LS_KEY, existingId);
          }
        } catch (err) {
          console.warn("[wizard] findDraftForCurrentUser failed:", err);
        }
      }
      if (existingId) {
        const draft = await getDraft(existingId);
        if (!cancelled && draft && draft.basics) {
          const b = draft.basics;
          setApplicantId(existingId);
          setInitial({
            full_name: b.full_name ?? "",
            email: b.email ?? "",
            phone: b.phone ?? "",
            country: b.country ?? "",
            state: b.state ?? "",
            city: b.city ?? "",
            university: b.university ?? "",
            role_interests: b.role_interests ?? [],
            role_other: b.role_other ?? "",
            linkedin_url: b.linkedin_url ?? "",
            portfolio_url: b.portfolio_url ?? "",
            github_url: b.github_url ?? "",
            twitter_url: b.twitter_url ?? "",
            availability: b.availability ?? "",
          });
          // Hydrate OTP verification state from server (the source of truth).
          if (b.email_verified_at && b.email) {
            setEmailVerified(true);
            setVerifiedEmail(b.email.toLowerCase());
          }
        } else if (!cancelled) {
          localStorage.removeItem(LS_KEY);
        }
      }
      if (!cancelled) setBootstrapped(true);
    }
    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---------- Step 1 autosave (via server action, service-role) ----------
  const saveStep1 = useCallback(
    async (data: BasicInfoData) => {
      if (!data.email || !data.full_name) return;
      setSaving("saving");
      const res = await saveDraft(applicantId, {
        full_name: data.full_name,
        email: data.email,
        phone: data.phone,
        city: data.city,
        university: data.university,
        role_interests: data.role_interests,
        role_other: data.role_other,
        linkedin_url: data.linkedin_url,
        portfolio_url: data.portfolio_url,
        github_url: data.github_url,
        twitter_url: data.twitter_url,
        availability: data.availability,
        source:
          typeof window !== "undefined"
            ? document.referrer || "direct"
            : null,
      });
      if (res.ok) {
        if (!applicantId) {
          setApplicantId(res.id);
          if (typeof window !== "undefined") localStorage.setItem(LS_KEY, res.id);
        }
        setSaving("saved");
        setTimeout(() => setSaving((s) => (s === "saved" ? "idle" : s)), 1500);
      } else {
        console.error("step 1 save error:", res.error);
        setSaving("error");
      }
    },
    [applicantId],
  );

  // ---------- Submit (final step) ----------
  // Bug fix (2026-06-09): wrapped in try/catch. Previously, if
  // submitApplication THREW (vs returned {ok:false}), the rejection was
  // swallowed: `submitting` stayed true forever and the user saw no
  // acknowledgement — the DB row showed submitted but the UI hung.
  //
  // Also surfaces a clearer error when applicantId is null (the previous
  // bare `return` did literally nothing; users couldn't tell why their
  // click was a no-op).
  const handleSubmit = useCallback(async () => {
    if (submitting) return;
    if (!applicantId) {
      setSubmitError(
        "We couldn't find your draft id. Please refresh the page (your answers are saved) and try again.",
      );
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      await flushNow(); // ensure last answers are persisted
      const res = await submitApplication(applicantId);
      if (res.ok) {
        if (typeof window !== "undefined") localStorage.removeItem(LS_KEY);
        router.push("/join/apply/submitted");
        // Don't reset `submitting` — the route is changing, the user will
        // land on the success page. Keeping submitting=true also blocks
        // an accidental double-click during the brief navigation window.
      } else {
        setSubmitError(res.error ?? "Something went wrong. Please try again.");
        setSubmitting(false);
      }
    } catch (err) {
      // Anything that escapes submitApplication's own try/catch lands here
      // (network error, runtime exception, etc.). Surface it to the user
      // instead of leaving them stuck on a spinner forever.
      console.error("[wizard] handleSubmit threw:", err);
      const message =
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.";
      setSubmitError(message);
      setSubmitting(false);
    }
  }, [applicantId, submitting, flushNow, router]);


  // Pre-bootstrap SSR view
  if (!bootstrapped) {
    return <BootstrapScreen />;
  }

  // Slide direction: new step > old step → slide in from right; backward → from left.
  const direction = step >= prevStep ? 1 : -1;

  // Step-slide animation variants (disabled for prefers-reduced-motion).
  const stepVariants = {
    enter: (dir: number) => ({
      opacity: 0,
      x: reducedMotion ? 0 : dir * 40,
    }),
    visible: {
      opacity: 1,
      x: 0,
    },
    exit: (dir: number) => ({
      opacity: 0,
      x: reducedMotion ? 0 : dir * -40,
    }),
  };

  // Shared props for Steps 2–6. setAnswer records the current step number.
  const stepProps = (n: number): StepProps => ({
    applicantId: applicantId ?? "",
    answers,
    setAnswer: (key, value) => setAnswer(key, value, n),
    onNext: async () => {
      await flushNow();
      setPrevStep(n);
      setStep(n + 1);
    },
    onBack: () => {
      setPrevStep(n);
      setStep(n - 1);
    },
    saving: answersSaving,
  });

  return (
    <MotionConfig reducedMotion="user">
      <VoiceConsentProvider>
        <div className="dsgn-play">
          <a href="#main" className="play-skip">Skip to content</a>
          {/* Brand mark — home-link escape hatch for users who land mid-funnel.
              Sits above StepProgress so it doesn't disturb the wizard's own
              chrome; height collapses to ~36px so it doesn't push the
              progress bar down meaningfully. */}
          <div className="play-stepshell__brand-row">
            <Link
              href="/"
              className="play-stepshell__brand"
              aria-label="Accqui — home (your progress will be saved)"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icon.svg"
                alt=""
                aria-hidden
                width={22}
                height={22}
                style={{ display: "block", borderRadius: 5 }}
              />
              <span>accqui</span>
            </Link>
            <Link
              href="/auth/signin?next=/join/apply"
              className="play-stepshell__brand-signin"
            >
              Sign in
            </Link>
          </div>
          <StepProgress
            currentStep={step}
            onJump={(target) => {
              if (target < step) {
                setPrevStep(step);
                setStep(target);
              }
            }}
          />

          <main id="main">
            <AnimatePresence mode="wait" custom={direction}>
              <motion.div
                key={step}
                custom={direction}
                variants={stepVariants}
                initial="enter"
                animate="visible"
                exit="exit"
                transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
              >
                {step === 1 && (
                  <Step1BasicInfo
                    initial={initial}
                    onChange={saveStep1}
                    onValidSubmit={(data) => {
                      setPrevStep(1);
                      saveStep1(data).then(() => setStep(2));
                    }}
                    saving={saving}
                    emailVerified={
                      emailVerified &&
                      verifiedEmail !== null &&
                      // Match against the email we BOOTSTRAPPED with; Step 1's
                      // local edits invalidate via onVerifiedChange so this
                      // stays correct.
                      verifiedEmail === (initial.email ?? "").toLowerCase()
                    }
                    onRequestOtp={async (email) => {
                      const fd = new FormData();
                      fd.set("email", email);
                      const { sendVerificationOtpAction } = await import(
                        "@/app/join/apply/otp-actions"
                      );
                      return sendVerificationOtpAction(fd);
                    }}
                    onVerifyOtp={async (email, code) => {
                      const fd = new FormData();
                      fd.set("email", email);
                      fd.set("code", code);
                      const { verifyOtpAction } = await import(
                        "@/app/join/apply/otp-actions"
                      );
                      const r = await verifyOtpAction(fd);
                      if (r.verified) {
                        setEmailVerified(true);
                        setVerifiedEmail(email.toLowerCase());
                        // Reflect the verified email back into `initial` so
                        // the parent's `emailVerified` prop check still
                        // passes after the round-trip.
                        setInitial((prev) => ({ ...prev, email }));
                      }
                      return r;
                    }}
                    onVerifiedChange={(v) => {
                      setEmailVerified(v);
                      if (!v) setVerifiedEmail(null);
                    }}
                  />
                )}
                {step === 2 && <Step2AboutYou {...stepProps(2)} />}
                {step === 3 && <Step3Built {...stepProps(3)} />}
                {step === 4 && <Step4Renting {...stepProps(4)} />}
                {step === 5 && <Step5MoveIn {...stepProps(5)} />}
                {step === 6 && (
                  <Step6Community
                    {...stepProps(6)}
                    // Step 6's onNext is the final submit, not an advance.
                    onNext={handleSubmit}
                  />
                )}
              </motion.div>
            </AnimatePresence>

            {submitError && (
              <div className="play-stepshell">
                <p
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    padding: "16px 20px",
                    borderRadius: 14,
                    border: "1.5px solid var(--error)",
                    background: "rgba(255, 77, 109, 0.06)",
                    color: "var(--error)",
                  }}
                  role="alert"
                >
                  {submitError}
                </p>
              </div>
            )}
            {submitting && (
              <div
                className="play-stepshell"
                /* Phase 5 audit fix (WCAG 4.1.3): screen-reader users now
                   hear "Submitting your application…" announced when the
                   final submit transition starts. */
                role="status"
                aria-live="polite"
              >
                <p
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: "0.18em",
                    textTransform: "uppercase",
                    color: "var(--muted)",
                  }}
                >
                  Submitting your application…
                </p>
              </div>
            )}

            {/* Total steps reference for any external display */}
            <span className="sr-only">{TOTAL_STEPS} steps</span>
          </main>
        </div>
      </VoiceConsentProvider>
    </MotionConfig>
  );
}
