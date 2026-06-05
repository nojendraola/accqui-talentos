"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StepProgress } from "./StepProgress";
import { Step1BasicInfo, type BasicInfoData } from "./Step1BasicInfo";
import { TOTAL_STEPS } from "./steps";
import { supabaseBrowser } from "@/lib/supabase/client";

// LocalStorage key for the in-flight draft applicant id (so the user can
// close the tab and resume on the same device). For cross-device resume
// we'll add magic-link auth in Phase 1C.
const LS_KEY = "accqui_talentos_draft_applicant_id";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function ApplicationWizard() {
  const [step, setStep] = useState(1);
  const [applicantId, setApplicantId] = useState<string | null>(null);
  const [initial, setInitial] = useState<Partial<BasicInfoData>>({});
  const [saving, setSaving] = useState<SaveStatus>("idle");
  const [bootstrapped, setBootstrapped] = useState(false);
  const supabase = useRef(supabaseBrowser());

  // ---------- Bootstrap: resume existing draft if we have one --------
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      const existingId =
        typeof window !== "undefined" ? localStorage.getItem(LS_KEY) : null;

      if (existingId) {
        const { data, error } = await supabase.current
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
        } else if (!cancelled && error) {
          // Bad id, ditch it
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

  // ---------- Autosave handler called by each step's onChange --------
  const saveStep1 = useCallback(
    async (data: BasicInfoData) => {
      // Need an email before we can save anything (FK / not-null).
      if (!data.email || !data.full_name) {
        return;
      }
      setSaving("saving");
      try {
        if (!applicantId) {
          // First save: create the draft applicant row.
          const { data: created, error } = await supabase.current
            .from("applicants")
            .insert({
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
              draft: true,
              source: typeof window !== "undefined" ? document.referrer || "direct" : null,
            })
            .select("id")
            .single();
          if (error) throw error;
          if (created?.id) {
            setApplicantId(created.id);
            if (typeof window !== "undefined") localStorage.setItem(LS_KEY, created.id);
          }
        } else {
          // Subsequent saves: update the row.
          const { error } = await supabase.current
            .from("applicants")
            .update({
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
            })
            .eq("id", applicantId);
          if (error) throw error;
        }
        setSaving("saved");
        setTimeout(() => setSaving((s) => (s === "saved" ? "idle" : s)), 1500);
      } catch (err) {
        console.error("autosave error:", err);
        setSaving("error");
      }
    },
    [applicantId],
  );

  if (!bootstrapped) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-xs font-bold uppercase tracking-[0.22em]" style={{ color: "var(--brand-gray)" }}>
          Loading…
        </div>
      </div>
    );
  }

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
            // Final flush save before advancing, then go to step 2.
            saveStep1(data).then(() => setStep(2));
          }}
          saving={saving}
        />
      )}
      {step > 1 && <PlaceholderStep step={step} totalSteps={TOTAL_STEPS} onBack={() => setStep(step - 1)} />}
    </>
  );
}

function PlaceholderStep({
  step,
  totalSteps,
  onBack,
}: {
  step: number;
  totalSteps: number;
  onBack: () => void;
}) {
  const titles = ["", "About you", "What you've built", "Your renting experience", "Move-in & deposit", "Community & beta tester"];
  return (
    <div className="max-w-3xl mx-auto px-6 py-20 text-center">
      <div className="text-xs font-bold uppercase tracking-[0.22em] mb-4" style={{ color: "var(--brand-rust)" }}>
        Step {step} of {totalSteps}
      </div>
      <h1
        className="text-5xl md:text-6xl leading-[0.95] tracking-tight mb-6"
        style={{ fontFamily: "var(--font-dm-serif)", color: "var(--brand-ink)" }}
      >
        {titles[step]}
      </h1>
      <p className="text-lg mb-12" style={{ color: "var(--brand-gray)" }}>
        Coming next — this step is being built. Your Step 1 answers are saved.
      </p>
      <button
        type="button"
        onClick={onBack}
        className="px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] border-2 border-[var(--brand-ink)] text-[var(--brand-ink)] hover:bg-[var(--brand-ink)] hover:text-[var(--brand-cream)] transition-colors"
      >
        ← Back
      </button>
    </div>
  );
}
