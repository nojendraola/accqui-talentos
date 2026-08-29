"use client";

// Renders the input area for a single flow screen, switching on screen.kind.
// Reuses the existing primitives (VoiceAnswerInput, RoleSelector, UploadField,
// MediaCapture, locations data, OTP callbacks) — this is presentation glue,
// not new logic.
//
// Two write targets:
//   - BASICS fields (legacyStep 1) write to the engine's `basics` object,
//     which is saved via saveDraft. Kinds: name, text(university), textarea
//     (availability), roles, location, links, email-otp.
//   - CANDIDATE fields write via setAnswer → candidate_answers. Everything else.

import { useRef, useState } from "react";
import { VoiceAnswerInput } from "@/components/join/VoiceAnswerInput";
import { RoleSelector } from "@/components/join/RoleSelector";
import { UploadField } from "@/components/join/UploadField";
import { MediaCapture } from "@/components/join/MediaCapture";
import { readArray, writeArray, type AnswerMap } from "@/components/join/types";
import {
  COUNTRIES,
  UK_CITIES,
  INDIAN_STATES,
  INDIAN_CITIES_BY_STATE,
} from "@/lib/locations";
import { normalizeUrl, type Platform } from "@/lib/url-normalize";
import type { OtpResult } from "@/app/join/apply/otp-actions";
import { OptionCard } from "./OptionCard";
import type { ScreenConfig } from "./screens";

// Only autofocus on devices with a fine pointer — on touch devices the
// keyboard would pop on every screen transition, hiding half the screen.
// React applies autoFocus imperatively on mount (no SSR attribute), so a
// module-level check is hydration-safe.
const CAN_AUTOFOCUS =
  typeof window !== "undefined" &&
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

export interface BasicsState {
  full_name: string;
  email: string;
  phone: string;
  country: string;
  state: string;
  city: string;
  university: string;
  role_interests: string[];
  role_other: string;
  linkedin_url: string;
  portfolio_url: string;
  github_url: string;
  twitter_url: string;
  availability: string;
}

export interface ScreenRendererProps {
  screen: ScreenConfig;
  // Candidate answers
  answers: Record<string, string>;
  setAnswer: (key: string, value: string, step?: number) => void;
  // Basics
  basics: BasicsState;
  setBasic: (patch: Partial<BasicsState>) => void;
  applicantId: string | null;
  // Auto-advance (yes/no + single)
  onAutoAdvance: () => void;
  // Skip the required CV step (escape hatch when upload won't work). Only the
  // CV file screen offers it; marks cv_present="skipped" and advances.
  onFileSkip?: () => void;
  // Set by GroupInput for every field after the first, so a grouped card doesn't
  // mount with focus on its LAST field (multiple autoFocus → last wins).
  noAutoFocus?: boolean;
  // Merged answer map (candidate answers + basics) — lets a group evaluate each
  // sub-field's showIf for inline conditional follow-ups.
  merged?: AnswerMap;
  // Set by GroupInput for every voice field AFTER the first, so the "your voice
  // is only used…" note shows once per screen rather than per question.
  hideVoiceNote?: boolean;
  // OTP
  emailVerified: boolean;
  onRequestOtp: (email: string) => Promise<OtpResult>;
  onVerifyOtp: (email: string, code: string) => Promise<OtpResult>;
  onVerifiedChange: (verified: boolean) => void;
}

export function ScreenRenderer(props: ScreenRendererProps) {
  const { screen } = props;
  switch (screen.kind) {
    case "name":
      return <NameInput {...props} />;
    case "phone":
      return <PhoneInput {...props} />;
    case "text":
      return <TextInput {...props} />;
    case "date":
      return <DateInput {...props} />;
    case "select":
      return <DropdownInput {...props} />;
    case "textarea":
    case "voice":
      return <TextareaInput {...props} />;
    case "yesno":
    case "single":
      return <SelectInput {...props} multi={false} />;
    case "multi":
      return <SelectInput {...props} multi />;
    case "roles":
      return <RolesInput {...props} />;
    case "location":
      return <LocationInput {...props} />;
    case "links":
      return <LinksInput {...props} />;
    case "email-otp":
      return <EmailOtpInput {...props} />;
    case "file":
      return <FileInput {...props} />;
    case "video":
      return <VideoInput {...props} />;
    case "consents":
      return <ConsentsInput {...props} />;
    case "gdpr":
      return <GdprInput {...props} />;
    case "group":
      return <GroupInput {...props} />;
    default:
      return null;
  }
}

// ── Group: several sub-fields on one card ──────────────────────────────────
// Pure layout: each field is a normal ScreenConfig rendered through the SAME
// per-kind dispatch above, so every field writes to the exact store it would as
// a standalone screen (setBasic for basics, setAnswer for candidate answers).
// A field's `heading` is shown as its sub-question; "" suppresses it for renderers
// that draw their own label (phone / location / links / university). `{...props}
// screen={f}` ORDER MATTERS — screen={f} must win over props.screen.
function GroupInput(props: ScreenRendererProps) {
  const fields = props.screen.fields ?? [];
  // Inline conditional follow-ups: a field with showIf only renders when its
  // predicate holds against the merged map (candidate answers + basics). Reading
  // `merged` keeps it reactive — answering the gate reveals the follow-up.
  const map = props.merged ?? props.answers;
  const visible = fields.filter((f) => !f.showIf || f.showIf(map));
  // The voice privacy note shows once per screen: only the FIRST visible voice
  // field renders it; later voice fields hide it.
  const firstVoiceIdx = visible.findIndex((f) => f.voice === true);
  return (
    <div className="play-flow__group">
      {visible.map((f, i) => (
        <div className="play-flow__group-field" key={f.id}>
          {f.heading ? <span className="play-flow__group-q">{f.heading}</span> : null}
          <ScreenRenderer
            {...props}
            screen={f}
            noAutoFocus={i > 0}
            hideVoiceNote={f.voice === true && i !== firstVoiceIdx}
          />
        </div>
      ))}
    </div>
  );
}

// ── Basics: name + university (plain text → basics) ────────────────────────
// Single inputs get the same .play-field label anatomy LocationInput uses,
// so every card reads identically inside.
function NameInput({ basics, setBasic }: ScreenRendererProps) {
  return (
    <label className="play-field">
      <span className="play-field__label">Full name</span>
      <input
        type="text"
        className="play-input"
        value={basics.full_name}
        autoFocus={CAN_AUTOFOCUS}
        autoComplete="name"
        placeholder="Your full name"
        onChange={(e) => setBasic({ full_name: e.target.value })}
      />
    </label>
  );
}

// Phone is an applicants column (saveDraft), like name — not a candidate
// answer. No validator anywhere: leaving it blank is fine.
function PhoneInput({ screen, basics, setBasic, noAutoFocus }: ScreenRendererProps) {
  return (
    <label className="play-field">
      <span className="play-field__label">Phone number</span>
      <input
        type="tel"
        className="play-input"
        value={basics.phone}
        autoFocus={CAN_AUTOFOCUS && !noAutoFocus}
        autoComplete="tel"
        inputMode="tel"
        placeholder={screen.placeholder}
        onChange={(e) => setBasic({ phone: e.target.value })}
      />
    </label>
  );
}

function TextInput(props: ScreenRendererProps) {
  const { screen, answers, setAnswer, basics, setBasic } = props;
  const isBasic = screen.legacyStep === 1 && screen.questionKey === "university";
  const value = isBasic
    ? basics.university
    : answers[screen.questionKey ?? ""] ?? "";
  const label = isBasic ? "University" : undefined;
  const input = (
    <input
      type="text"
      className="play-input"
      // When wrapped in a <label> below the <span> names it; when returned bare
      // it has no label, so point it at the visible question heading (rendered
      // by FlowEngine with id="flow-question").
      aria-labelledby={label ? undefined : "flow-question"}
      value={value}
      autoFocus={CAN_AUTOFOCUS && !props.noAutoFocus}
      placeholder={screen.placeholder}
      onChange={(e) => {
        const v = e.target.value;
        if (isBasic) setBasic({ university: v });
        else if (screen.questionKey)
          setAnswer(screen.questionKey, v, screen.legacyStep);
      }}
    />
  );
  if (!label) return input;
  return (
    <label className="play-field">
      <span className="play-field__label">{label}</span>
      {input}
    </label>
  );
}

// ── Date (→ candidate answers). Native date picker; stores an ISO yyyy-mm-dd
//    string. Used by Section 1 "Available start date". ─────────────────────
function DateInput(props: ScreenRendererProps) {
  const { screen, answers, setAnswer } = props;
  const key = screen.questionKey ?? "";
  return (
    <input
      type="date"
      className="play-input"
      aria-labelledby="flow-question"
      value={answers[key] ?? ""}
      autoFocus={CAN_AUTOFOCUS && !props.noAutoFocus}
      onChange={(e) => key && setAnswer(key, e.target.value, screen.legacyStep)}
    />
  );
}

// ── Dropdown select (→ candidate answers). Compact <select> for option lists
//    (Year of study, Internship duration). Option ids ARE the stored labels,
//    so the admin answers card reads naturally. ──────────────────────────────
function DropdownInput(props: ScreenRendererProps) {
  const { screen, answers, setAnswer } = props;
  const key = screen.questionKey ?? "";
  const options = screen.options ?? [];
  return (
    <select
      className="play-input"
      aria-labelledby="flow-question"
      value={answers[key] ?? ""}
      autoFocus={CAN_AUTOFOCUS && !props.noAutoFocus}
      onChange={(e) => key && setAnswer(key, e.target.value, screen.legacyStep)}
    >
      <option value="">Select…</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

// ── Textarea / voice (→ candidate answers, except availability → basics) ───
function TextareaInput(props: ScreenRendererProps) {
  const { screen, answers, setAnswer, basics, setBasic, applicantId } = props;
  const isAvailability =
    screen.legacyStep === 1 && screen.questionKey === "availability";
  const key = screen.questionKey ?? "";
  const value = isAvailability ? basics.availability : answers[key] ?? "";

  const onChange = (v: string) => {
    if (isAvailability) setBasic({ availability: v });
    else setAnswer(key, v, screen.legacyStep);
  };

  // availability never uses voice; candidate textareas use voice when flagged.
  if (screen.voice && !isAvailability) {
    return (
      <VoiceAnswerInput
        value={value}
        onChange={onChange}
        placeholder={screen.placeholder}
        rows={6}
        applicantId={applicantId ?? undefined}
        questionKey={key}
        step={screen.legacyStep}
        hideVoiceNote={props.hideVoiceNote}
      />
    );
  }
  return (
    <textarea
      className="play-textarea"
      aria-labelledby="flow-question"
      value={value}
      rows={isAvailability ? 3 : 6}
      autoFocus={CAN_AUTOFOCUS && !props.noAutoFocus}
      placeholder={screen.placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

// ── Yes/No + single-select (→ candidate answers, auto-advance) ─────────────
function SelectInput(props: ScreenRendererProps & { multi: boolean }) {
  const { screen, answers, setAnswer, multi, onAutoAdvance } = props;
  const key = screen.questionKey ?? "";
  const options = screen.options ?? [];

  if (multi) {
    const selected = new Set(readArray(answers[key]));
    const toggle = (id: string) => {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setAnswer(key, writeArray([...next]), screen.legacyStep);
    };
    return (
      <div
        className="play-flow__options"
        role="group"
        aria-labelledby="flow-question"
      >
        {options.map((o) => (
          <OptionCard
            key={o.id}
            option={o}
            multi
            selected={selected.has(o.id)}
            onSelect={() => toggle(o.id)}
          />
        ))}
      </div>
    );
  }

  // single / yesno — radio semantics, auto-advance, stacked column
  // (reference stacks all single-choice rows vertically).
  const current = answers[key] ?? "";
  return (
    <div
      className="play-flow__options"
      role="radiogroup"
      aria-labelledby="flow-question"
    >
      {options.map((o) => (
        <OptionCard
          key={o.id}
          option={o}
          selected={current === o.id}
          onSelect={() => {
            setAnswer(key, o.id, screen.legacyStep);
            if (screen.autoAdvance) onAutoAdvance();
          }}
        />
      ))}
    </div>
  );
}

// ── Roles (→ basics) ───────────────────────────────────────────────────────
function RolesInput({ basics, setBasic }: ScreenRendererProps) {
  return (
    <RoleSelector
      value={basics.role_interests}
      onChange={(next) => setBasic({ role_interests: next })}
      otherValue={basics.role_other}
      onOtherChange={(next) => setBasic({ role_other: next })}
    />
  );
}

// ── Location: country → state(IN) → city (→ basics) ────────────────────────
function LocationInput({ basics, setBasic, noAutoFocus }: ScreenRendererProps) {
  const isIndia = basics.country === "India";
  const isUK = basics.country === "United Kingdom";
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <label className="play-field">
        <span className="play-field__label">Country</span>
        <select
          className="play-input"
          value={basics.country}
          autoFocus={CAN_AUTOFOCUS && !noAutoFocus}
          autoComplete="country-name"
          onChange={(e) =>
            setBasic({ country: e.target.value, state: "", city: "" })
          }
        >
          <option value="">Select a country…</option>
          {COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>

      {isIndia && (
        <label className="play-field">
          <span className="play-field__label">State / Union territory</span>
          <select
            className="play-input"
            value={basics.state}
            onChange={(e) => setBasic({ state: e.target.value, city: "" })}
          >
            <option value="">Select a state…</option>
            {INDIAN_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="play-field">
        <span className="play-field__label">City</span>
        <input
          type="text"
          className="play-input"
          value={basics.city}
          autoComplete="address-level2"
          list={
            isUK
              ? "flow-city-uk"
              : isIndia && basics.state
                ? "flow-city-in"
                : undefined
          }
          placeholder={
            isUK
              ? "Leeds, London, Manchester…"
              : isIndia && basics.state
                ? "Mumbai, Bengaluru, Lucknow…"
                : "Your city"
          }
          onChange={(e) => setBasic({ city: e.target.value })}
        />
        {isUK && (
          <datalist id="flow-city-uk">
            {UK_CITIES.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        )}
        {isIndia && basics.state && (
          <datalist id="flow-city-in">
            {(INDIAN_CITIES_BY_STATE[basics.state] ?? []).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        )}
      </label>
    </div>
  );
}

// ── Links: 4 URL inputs (→ basics, with normalize-on-blur) ─────────────────
function LinksInput({ basics, setBasic, noAutoFocus }: ScreenRendererProps) {
  const fields: { key: keyof BasicsState; label: string; platform: Platform; ph: string }[] = [
    { key: "linkedin_url", label: "LinkedIn", platform: "linkedin", ph: "linkedin.com/in/you  or  @yourhandle" },
    { key: "portfolio_url", label: "Portfolio / personal site", platform: "portfolio", ph: "yoursite.com" },
    { key: "github_url", label: "GitHub", platform: "github", ph: "github.com/you  or  @yourhandle" },
    { key: "twitter_url", label: "X / Twitter", platform: "x", ph: "x.com/you  or  @yourhandle" },
  ];
  return (
    <div style={{ display: "grid", gap: 14 }}>
      {fields.map((f, i) => (
        <label className="play-field" key={f.key}>
          <span className="play-field__label">{f.label}</span>
          <input
            type="text"
            className="play-input"
            autoFocus={CAN_AUTOFOCUS && i === 0 && !noAutoFocus}
            value={basics[f.key] as string}
            placeholder={f.ph}
            onChange={(e) => setBasic({ [f.key]: e.target.value } as Partial<BasicsState>)}
            onBlur={(e) => {
              const raw = e.target.value.trim();
              if (!raw) return;
              const r = normalizeUrl(raw, f.platform);
              if (r.url) setBasic({ [f.key]: r.url } as Partial<BasicsState>);
            }}
          />
        </label>
      ))}
    </div>
  );
}

// ── Email + OTP gate (→ basics.email + verification) ───────────────────────
function EmailOtpInput(props: ScreenRendererProps) {
  const { basics, setBasic, emailVerified, onRequestOtp, onVerifyOtp, onVerifiedChange } = props;
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpError, setOtpError] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "verifying">("idle");
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => 0);
  // Escape-hatch tracking: 2+ resends or a lockout surfaces the manual-
  // verification help line, so nobody is hard-stuck on this screen.
  const [sendCount, setSendCount] = useState(0);
  const [lockedOut, setLockedOut] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  // Tick cooldown
  useTick(cooldownUntil > 0, () => setNow(Date.now()));
  const cooldownLeft = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(basics.email);
  const canSend = emailValid && status === "idle" && cooldownLeft === 0 && !emailVerified;
  const showManualHelp = !emailVerified && (lockedOut || sendCount >= 3);

  function send() {
    if (!canSend) return;
    setStatus("sending");
    setOtpError("");
    (async () => {
      const r = await onRequestOtp(basics.email.trim().toLowerCase());
      setStatus("idle");
      if (!r.ok) { setOtpError(r.message); return; }
      setOtpSent(true);
      setSendCount((n) => n + 1);
      setLockedOut(false); // fresh code resets the server's attempt counter
      setCooldownUntil(Date.now() + 60_000);
      setNow(Date.now());
    })();
  }
  function verify() {
    if (status !== "idle" || !/^\d{6}$/.test(otpCode)) return;
    setStatus("verifying");
    setOtpError("");
    (async () => {
      const r = await onVerifyOtp(basics.email.trim().toLowerCase(), otpCode);
      setStatus("idle");
      if (r.verified) { onVerifiedChange(true); setOtpSent(false); setOtpCode(""); }
      else {
        setOtpError(r.message);
        // The server wipes the row after 5 fails — the message is the only
        // lockout signal it exposes.
        if (/too many attempts/i.test(r.message)) setLockedOut(true);
      }
    })();
  }
  // Back out of a sent code (wrong address, typo). Client cooldown resets —
  // the server still rate-limits per address.
  function editEmail() {
    setOtpSent(false);
    setOtpCode("");
    setOtpError("");
    setLockedOut(false);
    setCooldownUntil(0);
    emailRef.current?.focus();
  }

  return (
    <div>
      {/* Name lives on this opening card too (merged from the old standalone
          name screen). The engine's email-otp gate requires it before advancing. */}
      <label className="play-field" style={{ marginBottom: 16 }}>
        <span className="play-field__label">Full name</span>
        <input
          type="text"
          className="play-input"
          value={basics.full_name}
          autoFocus={CAN_AUTOFOCUS}
          autoComplete="name"
          placeholder="Your full name"
          onChange={(e) => setBasic({ full_name: e.target.value })}
        />
      </label>
      <div className="play-otp-wrap">
        <input
          ref={emailRef}
          type="email"
          className={`play-input${emailVerified ? " play-input--verified" : ""}`}
          value={basics.email}
          autoFocus={false}
          autoComplete="email"
          readOnly={emailVerified}
          placeholder="you@example.com"
          onChange={(e) => {
            setBasic({ email: e.target.value });
            if (emailVerified) onVerifiedChange(false);
            setOtpSent(false);
            setOtpCode("");
            setOtpError("");
            setLockedOut(false);
          }}
        />
        {emailVerified ? (
          <span className="play-otp-badge" aria-label="Email verified">
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            </svg>
            Verified
          </span>
        ) : (
          <button type="button" className="play-otp-cta" onClick={send} disabled={!canSend}>
            {status === "sending" ? "Sending…" : cooldownLeft > 0 ? `Wait ${cooldownLeft}s` : otpSent ? "Resend code" : "Send code"}
          </button>
        )}
      </div>

      {otpSent && !emailVerified && (
        <div className="play-otp-panel" role="group" aria-label="Verify email">
          <label htmlFor="flow-otp-code" className="play-otp-panel__label">
            Enter the 6-digit code we sent to <strong>{basics.email}</strong>
          </label>
          <div className="play-otp-panel__row">
            <input
              id="flow-otp-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              autoFocus
              placeholder="••••••"
              className="play-input play-otp-input"
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            />
            <button type="button" className="play-otp-verify" onClick={verify} disabled={otpCode.length !== 6 || status !== "idle"}>
              {status === "verifying" ? "Verifying…" : "Verify"}
            </button>
          </div>
          {otpError && <p className="play-field__error" role="alert">{otpError}</p>}
          <div className="play-otp-panel__hint">
            {cooldownLeft > 0 ? <span>Resend in {cooldownLeft}s</span> : <button type="button" className="play-otp-resend" onClick={send} disabled={!canSend}>Resend the code</button>}
            <span aria-hidden="true"> · </span>
            <button type="button" className="play-otp-resend" onClick={editEmail}>
              Wrong address? Edit your email
            </button>
            <span aria-hidden="true"> · </span>
            <span>Code expires in 10 minutes.</span>
          </div>
        </div>
      )}

      {showManualHelp && (
        <p className="play-otp-panel__hint" style={{ marginTop: 10 }}>
          Still nothing? Check spam, or email{" "}
          <a href="mailto:hello@accqui.com" style={{ textDecoration: "underline", fontWeight: 600, color: "inherit" }}>
            hello@accqui.com
          </a>{" "}
          and we&apos;ll verify you manually.
        </p>
      )}
    </div>
  );
}

// ── File upload ────────────────────────────────────────────────────────────
function FileInput({ screen, applicantId, setAnswer, onFileSkip }: ScreenRendererProps) {
  if (!applicantId) {
    return (
      <p className="play-flow__helper">
        Add your name and verified email first, then you can attach files.
      </p>
    );
  }
  const kind = screen.uploadKind ?? "cv";
  // No helper prop — the engine-level ⓘ info box below the card owns
  // the helper copy; duplicating it inside the card reads as clutter.
  return (
    <UploadField
      applicantId={applicantId}
      kind={kind}
      label={kind === "portfolio" ? "Portfolio" : "Your CV"}
      // Record presence in the answer map so a required file screen's
      // validate() (e.g. nonEmpty("cv_present", …)) can see the upload.
      onPresenceChange={(present) =>
        setAnswer(`${kind}_present`, present ? "yes" : "", screen.legacyStep)
      }
      // Only the required CV offers a skip; the portfolio is already optional.
      onSkip={kind === "cv" ? onFileSkip : undefined}
    />
  );
}

// ── Video capture ────────────────────────────────────────────────────────
function VideoInput({ applicantId }: ScreenRendererProps) {
  if (!applicantId) {
    return (
      <p className="play-flow__helper">
        Add your name and verified email first, then you can record a hello.
      </p>
    );
  }
  return <MediaCapture applicantId={applicantId} mode="video" label="A 60-second hello" />;
}

// ── Consents: three yes/no toggles on one screen ──────────────────────────
function ConsentsInput({ answers, setAnswer }: ScreenRendererProps) {
  const items: { key: string; label: string; sub: string }[] = [
    { key: "consent_research", label: "Use my answers for research", sub: "Help us understand renting better (anonymised)." },
    { key: "consent_community", label: "Join the Accqui community", sub: "Discord, events, the occasional update." },
    { key: "consent_beta", label: "Early beta access", sub: "Test what we ship before anyone else." },
  ];
  return (
    <div
      className="play-flow__options"
      role="group"
      aria-labelledby="flow-question"
    >
      {items.map((it) => {
        const on = answers[it.key] === "yes";
        return (
          <OptionCard
            key={it.key}
            option={{ id: it.key, label: it.label, sublabel: it.sub }}
            multi
            selected={on}
            onSelect={() => setAnswer(it.key, on ? "no" : "yes", 6)}
          />
        );
      })}
    </div>
  );
}

// ── GDPR consent checkbox (hard gate) ──────────────────────────────────────
function GdprInput({ answers, setAnswer }: ScreenRendererProps) {
  const agreed = answers.gdpr_agreed === "yes";
  return (
    <label className="play-checkbox" style={{ alignItems: "flex-start" }}>
      <input
        type="checkbox"
        checked={agreed}
        onChange={(e) => setAnswer("gdpr_agreed", e.target.checked ? "yes" : "", 6)}
        required
        aria-required="true"
      />
      <span className="play-checkbox__label">
        I agree to the{" "}
        <a href="/privacy" target="_blank" rel="noreferrer" style={{ textDecoration: "underline", fontWeight: 600, color: "var(--blue-ink)" }}>
          privacy notice
        </a>{" "}
        and{" "}
        <a href="/terms" target="_blank" rel="noreferrer" style={{ textDecoration: "underline", fontWeight: 600, color: "var(--blue-ink)" }}>
          terms
        </a>
        , including Accqui storing my application and using my anonymised answers
        to improve Accqui and for research. You can withdraw any time.
        <span style={{ marginLeft: 4, color: "var(--coral)" }}>*</span>
      </span>
    </label>
  );
}

// ── tiny interval hook (cooldown ticker) ──────────────────────────────────
import { useEffect } from "react";
function useTick(active: boolean, fn: () => void) {
  useEffect(() => {
    if (!active) return;
    const id = setInterval(fn, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}
