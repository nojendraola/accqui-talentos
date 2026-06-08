"use client";

// Step 6 — Community & Beta.
// The final step. Three opt-in consent toggles, an optional free-text note,
// an optional 60-second video intro (MediaCapture, built by another agent),
// and a required GDPR agreement. The only hard requirement here is GDPR.
//
// All values are stored as candidate_answers via props.setAnswer. The wizard's
// submit handler reads consent_* / gdpr_agreed back out and maps the consents
// onto applicants.consent_* (see submitApplication in app/join/apply/actions.ts).

import { useState } from "react";
import type { StepProps } from "./types";
import { Field, StepShell, YesNoField } from "./fields";
import { VoiceAnswerInput } from "./VoiceAnswerInput";
import { MediaCapture } from "./MediaCapture";

const CONSENTS: { key: string; prompt: string; description: string }[] = [
  {
    key: "consent_research",
    prompt: "Use my renting answers for research",
    description:
      "Can we use your renting answers (anonymised) to shape what we build?",
  },
  {
    key: "consent_community",
    prompt: "Join the Accqui community",
    description:
      "Want to join the Accqui community? (Discord, events, feature votes)",
  },
  {
    key: "consent_beta",
    prompt: "Early beta access",
    description: "Want early access to test what we ship?",
  },
];

export function Step6Community(props: StepProps) {
  const { applicantId, answers, setAnswer, onNext, onBack, saving } = props;
  const [error, setError] = useState<string>("");

  const gdprAgreed = answers["gdpr_agreed"] === "yes";

  function toggleGdpr(checked: boolean) {
    setAnswer("gdpr_agreed", checked ? "yes" : "");
    if (checked && error) setError("");
  }

  function handleNext() {
    // GDPR is the only hard requirement on this step.
    if (answers["gdpr_agreed"] !== "yes") {
      setError(
        "Please tick the box to confirm you're happy for us to store your application.",
      );
      return;
    }
    onNext();
  }

  return (
    <StepShell
      stepNumber={6}
      totalSteps={6}
      title="Join the movement."
      subtitle="The last step. Tell us how involved you want to be."
      saving={saving}
      onBack={onBack}
      onNext={handleNext}
      nextLabel="Submit application →"
    >
      {/* ── 01 · Your preferences ─────────────────────────── */}
      <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
        <p
          style={{
            fontSize: "11px",
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: "0.22em",
            color: "var(--brand-rust, var(--coral))",
            margin: "0 0 18px",
            userSelect: "none",
          }}
        >
          01 · Your preferences
        </p>

        {/* Consent card rows — each on its own card with calm description text */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          {CONSENTS.map((c) => {
            const selected = answers[c.key] ?? "";
            return (
              <div
                key={c.key}
                style={{
                  background: "var(--card)",
                  border: "1.5px solid var(--line)",
                  borderRadius: "16px",
                  padding: "18px 20px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  transition: "border-color 0.18s",
                }}
              >
                <div>
                  <p
                    style={{
                      fontSize: "15px",
                      fontWeight: 700,
                      color: "var(--ink)",
                      margin: "0 0 4px",
                    }}
                  >
                    {c.prompt}
                  </p>
                  <p
                    style={{
                      fontSize: "13.5px",
                      lineHeight: 1.5,
                      color: "var(--muted)",
                      margin: 0,
                    }}
                  >
                    {c.description}
                  </p>
                </div>
                <YesNoField
                  value={selected}
                  onChange={(v) => setAnswer(c.key, v)}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* ── 02 · Anything else ────────────────────────────── */}
      <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        <p
          style={{
            fontSize: "11px",
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: "0.22em",
            color: "var(--brand-rust, var(--coral))",
            margin: "0 0 -4px",
            userSelect: "none",
          }}
        >
          02 · Anything else
        </p>

        <Field
          label="Anything else you'd like us to know?"
          helper="Optional. A sentence, a story, a question — whatever you'd like to add."
        >
          <VoiceAnswerInput
            value={answers["intro_note"] ?? ""}
            onChange={(v) => setAnswer("intro_note", v)}
            placeholder="Totally optional…"
            applicantId={applicantId}
            questionKey="intro_note"
            step={6}
          />
        </Field>

        {/* Optional video intro. MediaCapture handles its own recording/upload. */}
        <div>
          <span
            className="block text-xs font-bold uppercase tracking-[0.16em] mb-3"
            style={{ color: "var(--brand-ink, var(--ink))" }}
          >
            Say hello
          </span>
          <MediaCapture
            applicantId={applicantId}
            mode="video"
            label="Optional: a 60-second hello"
            helper="Record now or upload — totally optional, but a great way to stand out."
          />
        </div>
      </div>

      {/* ── GDPR — calm, card-style, not legalistic ────────── */}
      <div
        style={{
          borderTop: "3px solid var(--ink)",
          paddingTop: 28,
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        <p
          style={{
            fontSize: "11px",
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: "0.22em",
            color: "var(--muted)",
            margin: 0,
            userSelect: "none",
          }}
        >
          One last thing
        </p>

        {/* play-checkbox card pattern */}
        <label
          className="play-checkbox"
          style={error ? { borderColor: "var(--coral)" } : undefined}
        >
          <input
            type="checkbox"
            checked={gdprAgreed}
            onChange={(e) => toggleGdpr(e.target.checked)}
            required
            aria-required="true"
            aria-invalid={error ? true : undefined}
          />
          <span className="play-checkbox__label">
            I&apos;ve read the{" "}
            <a
              href="/privacy"
              target="_blank"
              rel="noreferrer"
              style={{ textDecoration: "underline", fontWeight: 600, color: "var(--brand-rust, var(--coral))" }}
            >
              privacy notice
            </a>{" "}
            and agree to Accqui storing my application.
            <span style={{ marginLeft: 4, color: "var(--brand-rust, var(--coral))" }}>*</span>
          </span>
        </label>

        {error && (
          <p
            style={{
              marginTop: 0,
              fontSize: "13.5px",
              fontWeight: 600,
              color: "var(--error)",
            }}
            role="alert"
          >
            {error}
          </p>
        )}

        {/* Prominent final submit button — the primary commitment moment, larger than standard nav. */}
        <button
          type="button"
          onClick={handleNext}
          aria-label="Submit your application to Accqui"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            fontFamily: "inherit",
            fontSize: "17px",
            fontWeight: 800,
            letterSpacing: "-0.01em",
            padding: "18px 40px",
            minHeight: 60,
            borderRadius: "999px",
            cursor: "pointer",
            border: "2px solid var(--ink)",
            background: "var(--ink)",
            color: "var(--paper)",
            width: "100%",
            transition: "background 0.18s, border-color 0.18s, transform 0.15s",
          }}
          onMouseEnter={(e) => {
            const arrow = e.currentTarget.querySelector<HTMLSpanElement>("[data-arrow]");
            if (arrow) arrow.style.transform = "translateX(4px)";
            e.currentTarget.style.background = "var(--blue)";
            e.currentTarget.style.borderColor = "var(--blue)";
          }}
          onMouseLeave={(e) => {
            const arrow = e.currentTarget.querySelector<HTMLSpanElement>("[data-arrow]");
            if (arrow) arrow.style.transform = "translateX(0)";
            e.currentTarget.style.background = "var(--ink)";
            e.currentTarget.style.borderColor = "var(--ink)";
          }}
        >
          Submit application
          <span
            data-arrow
            aria-hidden="true"
            style={{
              display: "inline-block",
              transition: "transform 0.2s ease",
            }}
          >
            →
          </span>
        </button>
      </div>
    </StepShell>
  );
}
