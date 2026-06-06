"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { StepProgress } from "./StepProgress";
import { Step1BasicInfo, type BasicInfoData } from "./Step1BasicInfo";
import { Step2AboutYou } from "./Step2AboutYou";
import { Step3Built } from "./Step3Built";
import { Step4Renting } from "./Step4Renting";
import { Step5MoveIn } from "./Step5MoveIn";
import { Step6Community } from "./Step6Community";
import { TOTAL_STEPS } from "./steps";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApplicationAnswers } from "@/hooks/useApplicationAnswers";
import { submitApplication } from "@/app/join/apply/actions";
import type { StepProps } from "./types";

// Local-storage key for the in-flight draft applicant id (so the user can
// close the tab and resume on the same device). Cross-device resume is via
// the /portal magic link once they've submitted.
const LS_KEY = "accqui_talentos_draft_applicant_id";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function ApplicationWizard() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [applicantId, setApplicantId] = useState<string | null>(null);
  const [initial, setInitial] = useState<Partial<BasicInfoData>>({});
  const [saving, setSaving] = useState<SaveStatus>("idle");
  const [bootstrapped, setBootstrapped] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const supabase = useRef(supabaseBrowser());

  // Steps 2–6 answers (candidate_answers, key/value, autosaved).
  const { answers, setAnswer, saving: answersSaving, flushNow } =
    useApplicationAnswers(applicantId);

  // ---------- Bootstrap: resume an existing draft if present ----------
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      const existingId =
        typeof window !== "undefined" ? localStorage.getItem(LS_KEY) : null;
      if (existingId) {
        const { data } = await supabase.current
          .from("applicants")
          .select(
            "full_name,email,phone,city,university,role_interests,role_other,linkedin_url,portfolio_url,github_url,twitter_url,availability,draft",
          )
          .eq("id", existingId)
          .maybeSingle();
        if (!cancelled && data && data.draft) {
          setApplicantId(existingId);
          setInitial({
            full_name: data.full_name ?? "",
            email: data.email ?? "",
            phone: data.phone ?? "",
            city: data.city ?? "",
            university: data.university ?? "",
            role_interests: data.role_interests ?? [],
            role_other: data.role_other ?? "",
            linkedin_url: data.linkedin_url ?? "",
            portfolio_url: data.portfolio_url ?? "",
            github_url: data.github_url ?? "",
            twitter_url: data.twitter_url ?? "",
            availability: data.availability ?? "",
          });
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

  // ---------- Step 1 autosave (writes to applicants columns) ----------
  const saveStep1 = useCallback(
    async (data: BasicInfoData) => {
      if (!data.email || !data.full_name) return;
      setSaving("saving");
      try {
        const payload = {
          full_name: data.full_name,
          email: data.email,
          phone: data.phone || null,
          city: data.city || null,
          university: data.university || null,
          role_interests: data.role_interests,
          role_other: data.role_other || null,
          linkedin_url: data.linkedin_url || null,
          portfolio_url: data.portfolio_url || null,
          github_url: data.github_url || null,
          twitter_url: data.twitter_url || null,
          availability: data.availability || null,
        };
        if (!applicantId) {
          const { data: created, error } = await supabase.current
            .from("applicants")
            .insert({
              ...payload,
              draft: true,
              source:
                typeof window !== "undefined"
                  ? document.referrer || "direct"
                  : null,
            })
            .select("id")
            .single();
          if (error) throw error;
          if (created?.id) {
            setApplicantId(created.id);
            if (typeof window !== "undefined")
              localStorage.setItem(LS_KEY, created.id);
          }
        } else {
          const { error } = await supabase.current
            .from("applicants")
            .update(payload)
            .eq("id", applicantId);
          if (error) throw error;
        }
        setSaving("saved");
        setTimeout(() => setSaving((s) => (s === "saved" ? "idle" : s)), 1500);
      } catch (err) {
        console.error("step 1 autosave error:", err);
        setSaving("error");
      }
    },
    [applicantId],
  );

  // ---------- Submit (final step) ----------
  const handleSubmit = useCallback(async () => {
    if (!applicantId || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    await flushNow(); // ensure last answers are persisted
    const res = await submitApplication(applicantId);
    if (res.ok) {
      if (typeof window !== "undefined") localStorage.removeItem(LS_KEY);
      router.push("/join/apply/submitted");
    } else {
      setSubmitError(res.error ?? "Something went wrong. Please try again.");
      setSubmitting(false);
    }
  }, [applicantId, submitting, flushNow, router]);

  if (!bootstrapped) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div
          className="text-xs font-bold uppercase tracking-[0.22em]"
          style={{ color: "var(--brand-gray)" }}
        >
          Loading…
        </div>
      </div>
    );
  }

  // Shared props for Steps 2–6. setAnswer records the current step number.
  const stepProps = (n: number): StepProps => ({
    applicantId: applicantId ?? "",
    answers,
    setAnswer: (key, value) => setAnswer(key, value, n),
    onNext: async () => {
      await flushNow();
      setStep(n + 1);
    },
    onBack: () => setStep(n - 1),
    saving: answersSaving,
  });

  return (
    <>
      <StepProgress
        currentStep={step}
        onJump={(target) => target < step && setStep(target)}
      />

      {step === 1 && (
        <Step1BasicInfo
          initial={initial}
          onChange={saveStep1}
          onValidSubmit={(data) => {
            saveStep1(data).then(() => setStep(2));
          }}
          saving={saving}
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

      {submitError && (
        <div className="max-w-3xl mx-auto px-6 pb-12">
          <p
            className="text-sm font-medium border-2 px-4 py-3"
            style={{
              color: "var(--brand-rust)",
              borderColor: "var(--brand-rust)",
            }}
            role="alert"
          >
            {submitError}
          </p>
        </div>
      )}
      {submitting && (
        <div className="max-w-3xl mx-auto px-6 pb-12">
          <p
            className="text-xs font-bold uppercase tracking-[0.22em]"
            style={{ color: "var(--brand-gray)" }}
          >
            Submitting your application…
          </p>
        </div>
      )}

      {/* Total steps reference for any external display */}
      <span className="sr-only">{TOTAL_STEPS} steps</span>
    </>
  );
}
